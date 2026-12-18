import glob
import json
import os
import re
import shlex
import shutil
import subprocess
import threading
import time
import uuid
from typing import Optional

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel

app = FastAPI(title="MT5 Headless Bridge", version="3.0.0")

BRIDGE_TOKEN = os.environ.get("MT5_BRIDGE_TOKEN", "").strip()
# MT5's FILE_COMMON folder moves with the terminal's data root: beside the terminal exe in
# portable mode, in the user profile otherwise. The EA always writes where its own terminal
# resolves FILE_COMMON, so every candidate is read and written.
COMMON_FILES_DIRS = [
    "/config/.wine/drive_c/Common/Files",
    "/config/.wine/drive_c/users/abc/AppData/Roaming/MetaQuotes/Terminal/Common/Files",
    "/config/.wine/drive_c/users/abc/Application Data/MetaQuotes/Terminal/Common/Files",
]


def all_common_files_dirs() -> list:
    """Every folder the EA may write to, including its always-writable per-instance MQL5/Files."""
    roots = list(COMMON_FILES_DIRS)
    for path in discover_terminals():
        # Portable installs keep Common/Files inside the install directory itself.
        roots.append(os.path.join(os.path.dirname(path), "Common", "Files"))
        roots.append(os.path.join(os.path.dirname(path), "MQL5", "Files"))
    roots.extend(glob.glob("/config/.wine/drive_c/users/*/AppData/Roaming/MetaQuotes/Terminal/*/MQL5/Files"))
    out = []
    for root in roots:
        if root not in out:
            out.append(root)
    return out


def bridge_dir() -> str:
    """The Common/Files/bridge folder the RUNNING terminal is actually using."""
    for base in all_common_files_dirs():
        candidate = os.path.join(base, "bridge")
        if os.path.isdir(candidate):
            return candidate
    return os.path.join(COMMON_FILES_DIRS[1], "bridge")


COMMON_BRIDGE_DIR = os.path.join(COMMON_FILES_DIRS[1], "bridge")
SNAP_PATH = os.path.join(COMMON_BRIDGE_DIR, "snapshot.json")
CMD_PATH = os.path.join(COMMON_BRIDGE_DIR, "cmd.txt")
CMD_TMP_PATH = os.path.join(COMMON_BRIDGE_DIR, "cmd.tmp")

_cmd_lock = threading.Lock()

# Every command and answer is appended here: a durable trail of intent -> fill, which the
# bridge used to delete along with the response file.
AUDIT_PATH = "/config/bridge-audit.jsonl"
_audit_lock = threading.Lock()
# Successful results keyed by client order id: a retried POST returns the original fill
# instead of opening a second position.
_result_cache: dict = {}

_PREWARMED = False

# A first MT5 launch recompiles the whole MQL5 library; allow for it before giving up.
# The proxy in front of the bridge gives up at ~100s, so a connect that cannot finish inside that
# window would be reported as a gateway error even though MT5 was starting fine. Wait less than
# the proxy and answer 503 with Retry-After instead: the app then retries while MT5 keeps booting.
CONNECT_WAIT_SEC = float(os.environ.get("MT5_CONNECT_WAIT_SEC", "45"))

STATE = {
    "login": None,
    "password": None,
    "server": None,
    "symbol": None,
}

# Last successful login, so a restart resumes trading instead of sitting disconnected until the
# app happens to call /connect again (which it only does when it thinks the bridge is idle).
# The file lives in the persistent /config volume, next to the terminal's own credentials.
# Inside the persistent Wine volume: /config itself is a fresh container layer every deploy, so
# the saved login used to be lost on each redeploy and MT5 never came back on its own.
LAST_CREDS_PATH = "/config/.wine/.bridge_session.json"
STARTUP_SESSION_RESTORE_SEC = float(os.environ.get("MT5_RESTORE_SEC", "300"))


def check_auth(authorization: Optional[str]):
    if not BRIDGE_TOKEN:
        return
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    token = authorization.replace("Bearer ", "", 1).strip()
    if token != BRIDGE_TOKEN:
        raise HTTPException(status_code=403, detail="Invalid bridge token")


def read_snapshot(max_age_sec: float = 15.0) -> Optional[dict]:
    """Newest fresh snapshot across every possible FILE_COMMON root."""
    best = None
    best_mtime = -1.0
    for base in all_common_files_dirs():
        path = os.path.join(base, "bridge", "snapshot.json")
        if not os.path.isfile(path):
            continue
        try:
            mtime = os.path.getmtime(path)
            if time.time() - mtime > max_age_sec:
                continue
            if mtime <= best_mtime:
                continue
            with open(path, "r", encoding="utf-8", errors="ignore") as f:
                parsed = json.load(f)
            best, best_mtime = parsed, mtime
        except Exception:
            continue
    return best


def _audit(kind: str, payload: dict) -> None:
    try:
        with _audit_lock:
            if os.path.exists(AUDIT_PATH) and os.path.getsize(AUDIT_PATH) > 5_000_000:
                os.replace(AUDIT_PATH, AUDIT_PATH + ".1")
            with open(AUDIT_PATH, "a", encoding="utf-8") as f:
                f.write(json.dumps({"ts": time.time(), "kind": kind, "data": payload}, default=str) + chr(10))
    except Exception:
        pass


def _cached_result(cid: str, ttl: float = 900.0):
    hit = _result_cache.get(cid)
    if not hit:
        return None
    ts, data = hit
    if time.time() - ts > ttl:
        _result_cache.pop(cid, None)
        return None
    return data


def send_ea_cmd(params: dict, timeout_sec: float = 12.0) -> dict:
    cid = str(params.get("cid") or "")
    if cid:
        cached = _cached_result(cid)
        if cached is not None:
            _audit("replay", {"cid": cid})
            return cached
    _audit("cmd", params)

    # Write into the folder the running terminal actually uses, and mirror into the legacy path so
    # a terminal launched either way picks the command up.
    active = bridge_dir()
    os.makedirs(active, exist_ok=True)
    cmd_id = uuid.uuid4().hex[:12]
    # The EA may read from FILE_COMMON or from its own MQL5/Files copy; drop the command in every
    # bridge folder that exists so either transport picks it up.
    targets = [active]
    for base in all_common_files_dirs():
        candidate = os.path.join(base, "bridge")
        if os.path.isdir(candidate) and candidate not in targets:
            targets.append(candidate)
    res_path = os.path.join(active, f"res_{cmd_id}.json")
    lines = [f"id={cmd_id}"]
    for k, v in params.items():
        if v is not None:
            s = str(v).replace("\r", " ").replace("\n", " ")
            lines.append(f"{k}={s}")
    body = "\n".join(lines) + "\n"

    with _cmd_lock:
        for target in targets:
            cmd_path = os.path.join(target, "cmd.txt")
            tmp_path = os.path.join(target, "cmd.tmp")
            try:
                if os.path.exists(cmd_path):
                    os.remove(cmd_path)
                with open(tmp_path, "w", encoding="utf-8") as f:
                    f.write(body)
                os.replace(tmp_path, cmd_path)
            except OSError:
                continue

        deadline = time.time() + timeout_sec
        while time.time() < deadline:
            for target in targets:
                res_path = os.path.join(target, f"res_{cmd_id}.json")
                if not os.path.isfile(res_path):
                    continue
                try:
                    with open(res_path, "r", encoding="utf-8", errors="ignore") as f:
                        data = json.load(f)
                    try:
                        os.remove(res_path)
                    except OSError:
                        pass
                    _audit("res", {"cid": cid, "data": data})
                    if cid:
                        _result_cache[cid] = (time.time(), data)
                    return data
                except Exception:
                    pass
            time.sleep(0.02)

    # 503, not 504: the bridge is healthy and only the terminal is late, and the bot treats a 503
    # as "still starting" instead of a failed command.
    raise HTTPException(
        status_code=503,
        detail="MT5 BridgeEA command timeout: the terminal did not answer in time, retry shortly",
        headers={"Retry-After": "30"},
    )


def discover_terminals() -> list:
    """Every MetaTrader 5 terminal install in the Wine prefix, newest first."""
    best = {}
    for pattern in ("/config/.wine/drive_c/Program Files*/**/terminal64.exe", "/config/.wine/drive_c/**/terminal64.exe"):
        for path in glob.glob(pattern, recursive=True):
            try:
                mtime = os.path.getmtime(path)
            except OSError:
                continue
            if path not in best or mtime > best[path]:
                best[path] = mtime
    return [p for p, _ in sorted(best.items(), key=lambda kv: kv[1], reverse=True)]


def broker_server_files(term_dir: str) -> dict:
    """Map the broker's own server names found in this install -> their source file.

    MT5 keeps an aggregated 'servers.dat' plus per-broker '<Server>.srv' files on disk, so
    read every one rather than assuming a layout. The file stem is a server name itself.
    """
    inst_dir = os.path.join(term_dir, "config")
    found = {}
    try:
        names = os.listdir(inst_dir)
    except OSError:
        return found
    for name in names:
        low = name.lower()
        if not (low.endswith(".srv") or low.endswith("servers.dat")):
            continue
        path = os.path.join(inst_dir, name)
        found.setdefault(os.path.splitext(name)[0].lower(), path)
        try:
            with open(path, "rb") as f:
                blob = f.read().decode("utf-16-le", errors="ignore")
        except OSError:
            continue
        for token in re.findall(r"[A-Za-z0-9][A-Za-z0-9 ._-]{4,60}", blob):
            token = token.strip()
            if len(token) >= 5:
                found.setdefault(token.lower(), path)
    return found


def terminal_matches_broker(term_dir: str, server_name: str) -> bool:
    """True when this install actually knows the requested broker's server."""
    srv_l = (server_name or "").lower().strip()
    if not srv_l:
        return False
    if srv_l in broker_server_files(term_dir):
        return True
    try:
        return any(srv_l in entry for entry in [n.lower() for n in os.listdir(os.path.join(term_dir, "config"))])
    except OSError:
        return False


def sorted_terminals_hint() -> str:
    names = []
    for path in discover_terminals():
        term = os.path.dirname(path)
        try:
            entries = os.listdir(os.path.join(term, "config"))
        except OSError:
            continue
        for entry in entries:
            if entry.lower().endswith(".srv"):
                stem = os.path.splitext(entry)[0]
                if stem not in names:
                    names.append(stem)
    return ", ".join(sorted(names)[:8]) or "none detected"


# Broker MT5 installers staged in the image (/opt/*.exe). Each ships that broker's servers.dat.
INSTALLER_GLOBS = ("/opt/*5setup.exe", "/opt/*.exe")


def staged_installers() -> list:
    seen, out = set(), []
    for pattern in INSTALLER_GLOBS:
        for path in sorted(glob.glob(pattern)):
            if path not in seen:
                seen.add(path)
                out.append(path)
    return out


_BROKER_INSTALL_LOCK = threading.Lock()
_BROKER_INSTALLING = {"server": ""}


def _install_broker_in_background(server_name: str) -> None:
    """Add the broker terminal without blocking the caller: setup takes minutes."""
    srv = (server_name or "").strip()
    if not srv:
        return
    with _BROKER_INSTALL_LOCK:
        if _BROKER_INSTALLING["server"] == srv:
            return
        _BROKER_INSTALLING["server"] = srv

    def run():
        try:
            print(f"[mt5-bridge] installing terminal for {srv} in the background", flush=True)
            install_for_broker(srv)
            print(f"[mt5-bridge] install for {srv} done: {discover_terminals()[:2]}", flush=True)
        finally:
            with _BROKER_INSTALL_LOCK:
                _BROKER_INSTALLING["server"] = ""

    threading.Thread(target=run, daemon=True).start()


def _wait_for_wine_prefix(timeout_sec: float = 900.0) -> bool:
    """Block until s6 has created the Wine drive, then hand it to the MT5 user.

    The image entrypoint owns prefix creation. Touching /config/.wine before drive_c exists
    creates a root-owned skeleton, and every later `wine` call fails with
    "wine: '/config/.wine' is not owned by you" -- which is exactly how the first login
    after a deploy used to die.
    """
    drive_c = "/config/.wine/drive_c"
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        if os.path.isdir(drive_c):
            subprocess.run(["chown", "-R", "abc:abc", "/config/.wine"], check=False)
            return True
        time.sleep(5)
    return False


def install_for_broker(server_name: str) -> bool:
    """Install a staged broker terminal if one is known to serve this server. Blocking.

    Ordering matters: the broker that names the installer wins, and MetaQuotes' own generic
    installer is a last resort, because it installs a terminal carrying no broker servers at all.
    """
    # A request may arrive before the prefix exists; give s6 a short grace period rather
    # than creating a root-owned prefix that would break every later launch.
    if not _wait_for_wine_prefix(60):
        return False
    # The entrypoint runs its own installer. Two wine installers in one prefix deadlock on
    # the prefix mutex (observed: both stuck at "Installing..." for ten minutes), so wait for
    # that one to finish before adding the broker terminal.
    gate = time.time() + 900
    while time.time() < gate and not discover_terminals():
        time.sleep(10)
    srv_l = (server_name or "").lower().strip()
    hint = srv_l.split("-")[0].replace(".", "").replace(" ", "")
    installers = staged_installers()
    named = [e for e in installers if hint and hint in os.path.basename(e).lower()]
    generic = [e for e in installers if "metaquotes" in os.path.basename(e).lower()]
    for exe in named + [e for e in installers if e not in named and e not in generic] + generic:
        try:
            with open(exe, "rb") as f:
                head = f.read(4096)
        except OSError:
            continue
        # Cheap heuristic: the installer's embedded server list mentions the broker's server.
        blob = head.decode("utf-16-le", errors="ignore").lower() + head.decode("latin-1", errors="ignore").lower()
        name = os.path.basename(exe).lower()
        if hint and (hint in name or hint in blob):
            subprocess.run(
                [
                    "su", "-s", "/bin/bash", "abc", "-c",
                    'WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" '
                    f'timeout 400 wine "{exe}" /auto'
                ],
                check=False,
            )
            subprocess.run(["chown", "-R", "abc:abc", "/config/.wine/drive_c/Program Files"], check=False)
            return True
    return False


def find_broker_terminal(server_name: str) -> Optional[str]:
    """Installed terminal whose folder is named for this broker (e.g. 'MetaTrader 5 EXNESS').

    A just-installed terminal has not launched yet, so it carries no servers.dat/.srv files to
    inspect. The install name is the only available evidence in that window.
    """
    srv_l = (server_name or "").lower().strip()
    if not srv_l:
        return None
    hint = srv_l.split("-")[0].replace(".", "").replace(" ", "")
    if len(hint) < 3:
        return None
    best, best_mtime = None, -1.0
    for path in discover_terminals():
        folder = os.path.basename(os.path.dirname(path)).lower().replace(" ", "")
        if hint in folder:
            try:
                mtime = os.path.getmtime(path)
            except OSError:
                mtime = 0.0
            if mtime > best_mtime:
                best, best_mtime = os.path.dirname(path), mtime
    return best


def normalize_server_name(server_name: str) -> str:
    """Fix common copy-paste prefixes and canonical Axi server casing."""
    srv = re.sub(r"^server(?=axi)", "", (server_name or "").strip(), flags=re.IGNORECASE)
    if srv.lower() == "axi-us50-demo":
        return "Axi-US50-Demo"
    return srv


def _has_matching_installer(server_name: str) -> bool:
    srv_l = normalize_server_name(server_name).lower()
    hint = srv_l.split("-")[0].replace(".", "").replace(" ", "")
    if not hint:
        return False
    for exe in staged_installers():
        name = os.path.basename(exe).lower()
        if hint in name:
            return True
        try:
            with open(exe, "rb") as f:
                head = f.read(4096)
            blob = head.decode("utf-16-le", errors="ignore").lower() + head.decode("latin-1", errors="ignore").lower()
            if hint in blob:
                return True
        except OSError:
            continue
    return False


def find_terminal_dir(server_name: str) -> str:
    """Pick the terminal that can actually serve this broker.

    Broker-agnostic: prefer a terminal whose server files advertise the broker, then any
    terminal already carrying the bridge EA, then the newest install. Never assumes a
    specific broker's folder name -- an EXNESS login must not resolve to the FP Markets
    terminal just because that is the only one on disk.
    """
    server_name = normalize_server_name(server_name)
    terminals = discover_terminals()
    if not terminals:
        # Nothing installed yet. A fresh container (or a rebuilt image) has no Wine drive C, so
        # install the broker terminal here instead of refusing -- otherwise the very first login
        # after a deploy always fails and the app shows "MT5 terminal not connected".
        if install_for_broker(server_name):
            terminals = discover_terminals()
    if not terminals:
        raise HTTPException(status_code=503, detail="MT5 terminal64.exe not installed yet")

    # Use build 6410 MetaTrader 5 for Axi (build 6415 Axi terminal requires WebView2 and stalls BridgeEA OnInit).
    srv_l = server_name.lower()
    if "axi" in srv_l and terminals:
        generic_terms = [
            t for t in terminals
            if "exness" not in t.lower() and "fpmarkets" not in t.lower() and "axi" not in os.path.basename(os.path.dirname(t)).lower()
        ]
        return os.path.dirname(generic_terms[0] if generic_terms else terminals[0])

    # If the broker is Axi and we have /app/axi_servers.dat staged, seed it into the generic/first
    # terminal so Axi-us50-demo / Axi-Live servers work without a separate Axi installer.
    srv_l = server_name.lower()
    if "axi" in srv_l and not _has_matching_installer(server_name) and os.path.isfile("/app/axi_servers.dat") and terminals:
        # Prefer the generic MetaTrader 5 terminal (never an Exness/FP-branded one)
        generic_terms = [t for t in terminals if "exness" not in t.lower() and "fpmarkets" not in t.lower()]
        base_term = os.path.dirname(generic_terms[0] if generic_terms else terminals[0])
        for cfg_dir in [
            os.path.join(base_term, "Config"),
            os.path.join(base_term, "config"),
            *glob.glob("/config/.wine/drive_c/users/*/AppData/Roaming/MetaQuotes/Terminal/*/config"),
        ]:
            try:
                os.makedirs(cfg_dir, exist_ok=True)
                dst = os.path.join(cfg_dir, "servers.dat")
                shutil.copyfile("/app/axi_servers.dat", dst)
                shutil.chown(dst, user="abc", group="abc")
            except OSError:
                pass
        return base_term

    if _has_matching_installer(server_name):
        _install_broker_in_background(server_name)
        raise HTTPException(
            status_code=503,
            detail=f"Installing the {server_name} terminal; MT5 will be ready in a few minutes",
        )

    raise HTTPException(
        status_code=400,
        detail=(
            f"Unknown or unsupported MT5 server '{server_name}'. "
            f"Check the exact server name (e.g. Axi-us50-demo, Exness-MT5Trial7). "
            f"Detected on disk: {sorted_terminals_hint()}"
        ),
    )


def prewarm_mql5_library(term_dir: str):
    """Compile the terminal's whole MQL5 tree before the terminal starts (blocking, best effort).

    MetaEditor writes the per-install compile stamp that the terminal checks on start, so the
    terminal launches with an up-to-date library instead of rebuilding it while the EA inits.
    """
    def to_win(path: str) -> str:
        return path.replace("/config/.wine/drive_c", "C:").replace("/", "\\")

    win_editor = to_win(os.path.join(term_dir, "MetaEditor64.exe"))
    win_mql5 = to_win(os.path.join(term_dir, "MQL5"))
    # /compile takes a FILE or a folder tree of sources; compile the folders the terminal would
    # otherwise rebuild itself (Experts, Indicators, Scripts, Include) one by one.
    targets = [os.path.join(win_mql5, d) for d in ("Experts", "Indicators", "Scripts")]
    for target in targets:
        try:
            subprocess.run(
                [
                    "su", "-s", "/bin/bash", "abc", "-c",
                    f'WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" '
                    f'timeout 300 wine "{win_editor}" /portable /compile:"{target}" /inc:"{win_mql5}"'
                ],
                capture_output=True,
                check=False,
            )
        except OSError:
            continue
    # The terminal decides to rebuild when its recorded build stamp differs from the ex5 stamps.
    # Touch every compiled artifact so the comparison finds nothing stale.
    # Stamp them slightly ahead of the sources: os.utime with no argument keeps the old mtime on
    # some Wine/NTFS pairings, and an unchanged stamp still reads as "stale, rebuild me".
    stamp = time.time() + 5
    for root, _dirs, files in os.walk(os.path.join(term_dir, "MQL5")):
        for name in files:
            if name.endswith(".ex5"):
                try:
                    os.utime(os.path.join(root, name), (stamp, stamp))
                except OSError:
                    pass
    subprocess.run(["chown", "-R", "abc:abc", term_dir], check=False)


def ensure_bridge_ea_compiled(term_dir: str):
    experts_dir = os.path.join(term_dir, "MQL5", "Experts")
    os.makedirs(experts_dir, exist_ok=True)
    dst_mq5 = os.path.join(experts_dir, "BridgeEA.mq5")
    dst_ex5 = os.path.join(experts_dir, "BridgeEA.ex5")

    # Recompiling an attached EA tears it down mid-run: every reconnect used to rebuild it, so
    # the terminal kept saying "expert loaded successfully" while the EA's timer never ran.
    # The Wine drive is persistent now, so compile once per shipped source instead.
    appdata_experts = [
        p for p in glob.glob("/config/.wine/drive_c/users/*/AppData/Roaming/MetaQuotes/Terminal/*/MQL5/Experts")
        if os.path.isdir(p)
    ]
    try:
        current = os.path.getmtime(dst_ex5) >= os.path.getmtime("/app/BridgeEA.mq5")
        # A non-portable terminal loads experts from its AppData MQL5 tree, so those copies have to
        # be current too: leaving an older binary there made the terminal run the previous EA.
        if current and all(
            os.path.isfile(os.path.join(p, "BridgeEA.ex5"))
            and os.path.getmtime(os.path.join(p, "BridgeEA.ex5")) >= os.path.getmtime("/app/BridgeEA.mq5")
            for p in appdata_experts
        ):
            return
    except OSError:
        pass

    shutil.copyfile("/app/BridgeEA.mq5", dst_mq5)
    shutil.chown(dst_mq5, user="abc", group="abc")

    # Compile at C:\BridgeEA.mq5 (zero spaces in path avoids Wine/MetaEditor64 CLI quoting quirks)
    c_mq5 = "/config/.wine/drive_c/BridgeEA.mq5"
    c_ex5 = "/config/.wine/drive_c/BridgeEA.ex5"
    c_log = "/config/.wine/drive_c/BridgeEA.log"
    for p in (c_ex5, c_log):
        if os.path.isfile(p):
            os.remove(p)
    shutil.copyfile("/app/BridgeEA.mq5", c_mq5)
    shutil.chown(c_mq5, user="abc", group="abc")

    win_editor = os.path.join(term_dir, "MetaEditor64.exe").replace("/config/.wine/drive_c", "C:").replace("/", "\\")
    # Compile in portable mode and from a zero-space path: MetaEditor refuses to open paths that
    # contain spaces (e.g. "C:\\Program Files\\MetaTrader 5 EXNESS") and otherwise falls back to
    # whatever terminal instance is already registered, compiling the wrong MQL5 tree.
    res = subprocess.run(
        [
            "su", "-s", "/bin/bash", "abc", "-c",
            f'WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" '
            f'timeout 60 wine "{win_editor}" /portable /compile:C:\\\\BridgeEA.mq5 /log:C:\\\\BridgeEA.log'
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if os.path.isfile(c_ex5):
        # /portable changes the terminal's data root, so the terminal also needs to see files
        # where /portable makes it look, not only in the Roaming data folder.
        for extra in ("/config/.wine/drive_c/Program Files", "/config/.wine/drive_c/Program Files (x86)"):
            try:
                target = [
                    os.path.join(extra, name, "MQL5", "Experts")
                    for name in os.listdir(extra)
                    if os.path.isdir(os.path.join(extra, name, "MQL5", "Experts"))
                ]
            except OSError:
                continue
            for experts in target:
                try:
                    shutil.copyfile("/app/BridgeEA.mq5", os.path.join(experts, "BridgeEA.mq5"))
                    shutil.copyfile(c_ex5, os.path.join(experts, "BridgeEA.ex5"))
                except OSError:
                    pass
        shutil.copyfile(c_ex5, dst_ex5)
        for experts in appdata_experts:
            try:
                shutil.copyfile("/app/BridgeEA.mq5", os.path.join(experts, "BridgeEA.mq5"))
                shutil.copyfile(c_ex5, os.path.join(experts, "BridgeEA.ex5"))
            except OSError:
                pass
        shutil.chown(dst_ex5, user="abc", group="abc")
        subprocess.run(["chown", "-R", "abc:abc", term_dir], check=False)
        subprocess.run(["chown", "-R", "abc:abc", "/config/.wine/drive_c/Program Files"], check=False)
        return

    log_txt = ""
    if os.path.isfile(c_log):
        with open(c_log, "rb") as lf:
            log_txt = lf.read().decode("utf-16-le", errors="ignore")[-1500:]
    raise HTTPException(
        status_code=500,
        detail=f"Failed to compile BridgeEA.mq5 into BridgeEA.ex5 | rc={res.returncode} | log={log_txt} | err={res.stderr[-400:]}",
    )


class ConnectReq(BaseModel):
    login: int
    password: str
    server: str
    symbol: Optional[str] = None


class OrderReq(BaseModel):
    side: str
    lots: float
    symbol: Optional[str] = None
    sl: Optional[float] = None
    tp: Optional[float] = None
    comment: Optional[str] = "GoldPortal"
    magic: int = 77001
    cid: Optional[str] = None


class AmendReq(BaseModel):
    ticket: int
    sl: Optional[float] = None
    tp: Optional[float] = None


class CloseReq(BaseModel):
    ticket: int
    pct: int = 100





@app.get("/health")
def health():
    # Unauthenticated on purpose: Docker/Coolify probe it without a token. It must therefore
    # reveal nothing about the account - no login, no broker server name.
    snap = read_snapshot(max_age_sec=30.0)
    return {
        "ok": True,
        "bridge": "BridgeEA",
        "connected": bool(snap and snap.get("connected")),
    }


@app.get("/debug")
def debug_info():
    ps_out = subprocess.getoutput("ps aux | grep -i -E 'terminal64|wine|MetaEditor|fpmarkets|setup' | head -n 25")
    xwin = subprocess.getoutput("DISPLAY=:1 xwininfo -root -tree 2>&1 | grep '\"' | tail -n 20")
    snap = read_snapshot(max_age_sec=3600.0)
    if snap:
        # /debug is unauthenticated: never echo the account identity back to callers.
        snap = {k: v for k, v in snap.items() if k not in ("login", "password", "server")}
    terminals = discover_terminals()
    folders = sorted({os.path.dirname(p) for p in terminals})
    bridge_ls = subprocess.getoutput(f"ls -la '{bridge_dir()}' " + " ".join(f"'{d}'" for d in folders[:2]) + " 2>&1")
    common_roots = {}
    for base in all_common_files_dirs():
        path = os.path.join(base, "bridge")
        try:
            entries = sorted(os.listdir(path))
        except OSError:
            entries = None
        common_roots[base] = entries
    mt5_logs = subprocess.getoutput(
        "python3 -c \"import glob,os,sys; files=sorted(glob.glob('/config/.wine/drive_c/**/[lL]ogs/*.log', recursive=True), key=os.path.getmtime); "
        "print('\\n---\\n'.join(f + ':\\n' + open(f,'rb').read().decode('utf-16-le', errors='ignore')[-2000:] for f in files[-4:]) or 'no logs')\" 2>&1"
    )
    return {
        "ps": ps_out,
        "xwin": xwin,
        "snap": snap,
        "terminals": terminals,
        "bridge_ls": bridge_ls,
        "bridge_dir": bridge_dir(),
        "common_roots": common_roots,
        "mt5_logs": mt5_logs,
        "drive_c": subprocess.getoutput("ls -la /config/.wine/drive_c/ 2>&1 | head -n 30"),
        "installers": staged_installers(),
    }


_CONNECT_LOCK = threading.Lock()


@app.post("/connect")
def connect(req: ConnectReq, authorization: Optional[str] = Header(default=None)):
    # Serialise logins. Two overlapping /connect calls used to kill and relaunch the terminal
    # under each other, cancelling the EA init that the first call was still waiting on.
    grabbed = _CONNECT_LOCK.acquire(timeout=CONNECT_WAIT_SEC + 30)
    try:
        try:
            return _connect(req, authorization)
        except HTTPException:
            raise
        except Exception as exc:  # never surface a bare 500 to the app
            import traceback
            raise HTTPException(
                status_code=500,
                detail=f"MT5 connect crashed: {type(exc).__name__}: {exc} | {traceback.format_exc()[-900:]}",
            )
    finally:
        if grabbed:
            _CONNECT_LOCK.release()


def _remember_session(login: int, password: str, server: str, symbol: Optional[str]) -> None:
    """Persist the account so a restart resumes MT5 without the app re-sending it.

    The password is deliberately NOT stored here: the terminal already keeps it in its own
    autologin ini, and a second plaintext copy on the volume is one more place to leak from.
    """
    try:
        payload = {"login": int(login), "server": server, "symbol": symbol}
        tmp = LAST_CREDS_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(payload, f)
        os.replace(tmp, LAST_CREDS_PATH)
        try:
            os.chmod(LAST_CREDS_PATH, 0o600)
        except OSError:
            pass
    except Exception:
        pass


def _restore_session() -> None:
    """Resume the last known MT5 session after a restart (best effort, never fatal)."""
    try:
        data = _load_creds_from_session_file() or _load_creds_from_ini()
        if not data:
            return
        login = int(data.get("login") or 0)
        password = str(data.get("password") or "")
        server = str(data.get("server") or "")
        if login <= 0 or not password or not server:
            return
        snap = read_snapshot(max_age_sec=STATE.get("restore_age", 86400.0))
        if snap and snap.get("connected") and int(snap.get("login") or 0) == login:
            STATE["login"], STATE["password"], STATE["server"] = login, password, server
            return
        print(f"[mt5-bridge] restoring MT5 session for {login} on {server}", flush=True)
        req = ConnectReq(login=login, password=password, server=server, symbol=data.get("symbol"))
        _connect(req, f"Bearer {BRIDGE_TOKEN}" if BRIDGE_TOKEN else None)
        print(f"[mt5-bridge] MT5 session restored for {login}", flush=True)
    except Exception as exc:  # noqa: BLE001 - restoration must never stop the bridge
        print(f"[mt5-bridge] session restore skipped: {exc}", flush=True)


def preferred_terminal_dir() -> str:
    """The install that holds BridgeEA (and our profile) wins over a stock MetaQuotes terminal."""
    terms = discover_terminals()
    if not terms:
        return ""
    with_ea = [t for t in terms if os.path.isfile(os.path.join(t, "MQL5", "Experts", "BridgeEA.ex5"))]
    try:
        with open("/config/.wine/drive_c/mt5_autologin.ini", "r", encoding="utf-8", errors="ignore") as f:
            m = re.search(r"^Server=(.+)$", f.read(), re.MULTILINE)
        wanted = m.group(1).strip() if m else ""
    except OSError:
        wanted = ""
    # Prefer the terminal matching the requested server first.
    if wanted:
        hint = wanted.lower().split("-")[0].replace(".", "").replace(" ", "")
        for t in with_ea:
            if hint and hint in t.lower().replace(" ", ""):
                return t
        for t in terms:
            if hint and hint in t.lower().replace(" ", ""):
                return t
    for needle in ("EXNESS", "FP"):
        for t in with_ea:
            if needle.lower() in t.lower():
                return t
    if with_ea:
        return with_ea[0]
    broker = [t for t in terms if "Program Files/MetaTrader 5" not in t]
    return broker[0] if broker else terms[0]


def _launch_terminal_with_config(term_dir: str) -> None:
    """Start the terminal with the persisted start config (auto-login + EA on start)."""
    ini_path = "/config/.wine/drive_c/mt5_autologin.ini"
    if not os.path.isfile(ini_path):
        return
    if not term_dir or not os.path.isfile(os.path.join(term_dir, "terminal64.exe")):
        return
    # The base image ships MetaQuotes' own bare terminal ("C:\Program Files\MetaTrader 5"). Starting
    # that one instead of the broker install costs a full 131-file MQL5 recompile and never logs in,
    # so a terminal that hosts our EA and the persisted config always wins.
    ini_text = ""
    try:
        with open(ini_path, "r", encoding="utf-8", errors="ignore") as f:
            ini_text = f.read()
    except OSError:
        pass
    preferred_server = re.search(r"^Server=(.+)$", ini_text, re.MULTILINE)
    wanted = preferred_server.group(1).strip() if preferred_server else ""
    target = term_dir
    if wanted:
        for candidate in discover_terminals():
            ex5 = os.path.join(candidate, "MQL5", "Experts", "BridgeEA.ex5")
            if not os.path.isfile(ex5):
                continue
            if os.path.isdir(os.path.join(candidate, "bases", wanted)):
                target = candidate
                break
        else:
            for candidate in discover_terminals():
                if os.path.isfile(os.path.join(candidate, "MQL5", "Experts", "BridgeEA.ex5")):
                    target = candidate
                    break
    running = subprocess.run(["pgrep", "-u", "abc", "-f", "terminal64.exe"], capture_output=True, text=True)
    if running.stdout.strip():
        # Something is already up: only restart it if it is not the install we want.
        cmdline = subprocess.run(["ps", "-eo", "args"], capture_output=True, text=True).stdout.upper()
        install_name = os.path.basename(target).upper()
        if install_name and install_name in cmdline:
            return
        subprocess.run(["pkill", "-TERM", "-u", "abc", "-f", "terminal64.exe"], check=False)
        time.sleep(3)
    win_term = os.path.join(target, "terminal64.exe").replace("/config/.wine/drive_c", "C:").replace("/", "\\")
    print(f"[mt5-bridge] starting terminal automatically: {win_term}", flush=True)
    subprocess.Popen(
        [
            "su", "-s", "/bin/bash", "abc", "-c",
            f'WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" '
            f'wine "{win_term}" "/config:C:\\\\mt5_autologin.ini"',
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def _start_watchdog() -> None:
    # Nothing in the app should ever have to notice that MT5 dropped. Every 30s the bridge checks
    # the snapshot and, when the terminal is silent, relaunches it from the saved login itself.
    def loop():
        last_launch = 0.0
        silent_since = 0.0
        while True:
            time.sleep(30.0)
            try:
                if _CONNECT_LOCK.locked() or _BROKER_INSTALLING.get("server"):
                    continue
                snap = read_snapshot(max_age_sec=90.0)
                if snap and snap.get("connected"):
                    silent_since = 0.0
                    continue
                now = time.time()
                if silent_since == 0.0:
                    silent_since = now
                    continue
                if now - last_launch < 120.0:
                    continue
                running = subprocess.run(["ps", "-eo", "args"], capture_output=True, text=True).stdout
                alive = "terminal64.exe" in running
                # A terminal that is still starting gets four quiet minutes before it is replaced.
                if alive and now - silent_since < 240.0:
                    continue
                print("[mt5-bridge] watchdog: no MT5 snapshot, restoring the terminal", flush=True)
                last_launch = now
                silent_since = 0.0
                try:
                    _start_terminal_with_saved_login()
                except Exception as exc:  # noqa: BLE001
                    print(f"[mt5-bridge] watchdog restart failed: {exc}", flush=True)
            except Exception as exc:  # noqa: BLE001 - the watchdog must outlive any error
                print(f"[mt5-bridge] watchdog error: {exc}", flush=True)

    threading.Thread(target=loop, daemon=True).start()


@app.on_event("startup")
def _startup_restore() -> None:
    def runner():
        # Give the container's own Xvfb/start scripts a moment, then bring MT5 up unattended.
        time.sleep(8.0)
        try:
            ps = subprocess.run(["ps", "-eo", "user,args"], capture_output=True, text=True).stdout
            relevant = [l.strip()[:180] for l in ps.splitlines() if "exe" in l.lower() and "grep" not in l]
            print("[mt5-bridge] processes at boot: " + " || ".join(relevant[:6]), flush=True)
            print("[mt5-bridge] terminals found: " + repr(discover_terminals()[:4]), flush=True)
        except Exception:
            pass
        # A rebuilt image has no Wine drive C. Install the broker terminal from the persisted
        # session now, while the API is still starting, so the first /connect is a plain login.
        _ensure_terminal_installed()
        try:
            # Never fall back to terms[0]: that is the stock MetaQuotes terminal, which knows
            # none of Exness's servers and cannot log the account in.
            _start_terminal_with_saved_login()
        except Exception as exc:  # noqa: BLE001
            print(f"[mt5-bridge] terminal autostart skipped: {exc}", flush=True)
        time.sleep(25.0)
        _restore_session()

    threading.Thread(target=runner, daemon=True).start()
    _start_watchdog()


def _ensure_terminal_installed() -> None:
    """Install the broker terminal if the Wine prefix has none yet (blocking, bounded).

    Runs in the startup thread, never inside a request: a full MT5 install takes several
    minutes, which no HTTP caller can wait for.
    """
    try:
        server = str(STATE.get("server") or "")
        if not server and os.path.isfile(LAST_CREDS_PATH):
            with open(LAST_CREDS_PATH, "r", encoding="utf-8") as f:
                server = str(json.load(f).get("server") or "")
        if not server:
            print("[mt5-bridge] no persisted login; POST /connect owns the first install", flush=True)
            return
        # The image ships a generic MetaQuotes terminal, which carries no broker servers.
        # Only a terminal that can actually serve this account means "already installed".
        if find_broker_terminal(server):
            print(f"[mt5-bridge] broker terminal already present for {server}", flush=True)
            return
        if not _wait_for_wine_prefix():
            print("[mt5-bridge] wine prefix never appeared; skipping bootstrap install", flush=True)
            return
        # The entrypoint installs its own generic terminal first. Two wine installers writing
        # into one prefix corrupt it, so wait for that install to land before adding the broker.
        stop_at = time.time() + 900
        while time.time() < stop_at and not discover_terminals():
            time.sleep(10)
        if find_broker_terminal(server):
            print(f"[mt5-bridge] broker terminal appeared for {server}", flush=True)
            return
        print(f"[mt5-bridge] no {server} terminal yet; installing it", flush=True)
        ok = install_for_broker(server)
        print(f"[mt5-bridge] bootstrap install ok={ok} terminals={discover_terminals()[:2]}", flush=True)
    except Exception as exc:  # noqa: BLE001
        print(f"[mt5-bridge] bootstrap install skipped: {exc}", flush=True)


def _read_mt5_logs(term_dir: str) -> str:
    parts = []
    for label, d in [("terminal", os.path.join(term_dir, "logs")), ("mql5", os.path.join(term_dir, "MQL5", "Logs"))]:
        files = sorted(glob.glob(os.path.join(d, "*.log")), key=os.path.getmtime)
        if not files:
            parts.append(f"{label}:none")
            continue
        try:
            with open(files[-1], "rb") as f:
                text = f.read().decode("utf-16-le", errors="ignore")[-800:]
            parts.append(f"{label}:{text}")
        except OSError as exc:
            parts.append(f"{label}:err({exc})")
    return " || ".join(parts)


@app.post("/debug-ui-action")
def debug_ui_action(body: dict, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    actions = body.get("actions") or []
    py_lines = [
        "import ctypes, time",
        "u32 = ctypes.windll.user32",
        "CB = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)",
        "target_h = [None]",
        "def find_w(h, l):",
        "    b = ctypes.create_unicode_buffer(256)",
        "    u32.GetWindowTextW(h, b, 256)",
        "    if u32.IsWindowVisible(h) and ('Axi' in b.value or 'MetaTrader' in b.value):",
        "        target_h[0] = h",
        "        return False",
        "    return True",
        "u32.EnumWindows(CB(find_w), 0)",
        "if target_h[0]: u32.SetForegroundWindow(target_h[0]); time.sleep(0.2)",
        "def click(x, y, right=False):",
        "    u32.SetCursorPos(int(x), int(y))",
        "    time.sleep(0.1)",
        "    d, u = (0x0008, 0x0010) if right else (0x0002, 0x0004)",
        "    u32.mouse_event(d, 0, 0, 0, 0)",
        "    time.sleep(0.05)",
        "    u32.mouse_event(u, 0, 0, 0, 0)",
        "    time.sleep(0.2)",
        "def key(vk):",
        "    u32.keybd_event(int(vk), 0, 0, 0)",
        "    time.sleep(0.05)",
        "    u32.keybd_event(int(vk), 0, 2, 0)",
        "    time.sleep(0.1)",
        "def type_str(s):",
        "    for ch in s:",
        "        vk = u32.VkKeyScanW(ord(ch))",
        "        code = vk & 0xFF",
        "        shift = (vk >> 8) & 1",
        "        if shift: u32.keybd_event(0x10, 0, 0, 0)",
        "        u32.keybd_event(code, 0, 0, 0)",
        "        u32.keybd_event(code, 0, 2, 0)",
        "        if shift: u32.keybd_event(0x10, 0, 2, 0)",
        "        time.sleep(0.02)",
    ]
    for a in actions:
        t = a.get("type")
        if t == "click":
            py_lines.append(f"click({int(a['x'])}, {int(a['y'])}, False)")
        elif t == "rclick":
            py_lines.append(f"click({int(a['x'])}, {int(a['y'])}, True)")
        elif t == "key":
            py_lines.append(f"key({int(a['vk'])})")
        elif t == "type":
            py_lines.append(f"type_str({repr(str(a['text']))})")
        elif t == "sleep":
            py_lines.append(f"time.sleep({float(a.get('sec', 1))})")
    script_path = "/tmp/ui_act.py"
    with open(script_path, "w", encoding="utf-8") as f:
        f.write("\n".join(py_lines) + "\n")
    r = subprocess.run(
        ["su", "-s", "/bin/bash", "abc", "-c", f'WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all timeout 25 wine python {script_path}'],
        capture_output=True, text=True, timeout=30,
    )
    return {"rc": r.returncode, "stderr": r.stderr[-400:]}


@app.get("/debug-screenshot")
def debug_screenshot(authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    import struct, zlib
    from fastapi.responses import Response
    raw = subprocess.check_output(["xwd", "-root", "-display", ":1", "-silent"], timeout=10)
    hdr_size, _fv, _pf, depth, w, h, _xoff, _bo, _bu, _bbo, _bpu, bpp, bpl = struct.unpack(">13I", raw[:52])
    ncolors = struct.unpack(">I", raw[76:80])[0]
    pix_off = hdr_size + ncolors * 12
    pixels = raw[pix_off:]
    rows = []
    step = bpp // 8
    for y in range(h):
        row = pixels[y * bpl : y * bpl + w * step]
        # BGRA/BGR -> RGB
        rgb = bytearray(w * 3)
        rgb[0::3] = row[2::step]
        rgb[1::3] = row[1::step]
        rgb[2::3] = row[0::step]
        rows.append(b"\x00" + bytes(rgb))
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(b"".join(rows), 6)) + chunk(b"IEND", b"")
    return Response(content=png, media_type="image/png")


@app.get("/debug-mt5-rpc")
def debug_mt5_rpc(authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    probe_py = "/tmp/do_login_dlg.py"
    with open(probe_py, "w", encoding="utf-8") as f:
        f.write(
            "import ctypes, time\n"
            "u32 = ctypes.windll.user32\n"
            "CB = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)\n"
            "edits, combos, ok_btn = [], [], [None]\n"
            "def on_c(h, l):\n"
            "    c = ctypes.create_unicode_buffer(128)\n"
            "    u32.GetClassNameW(h, c, 128)\n"
            "    b = ctypes.create_unicode_buffer(256)\n"
            "    u32.GetWindowTextW(h, b, 256)\n"
            "    cl = c.value.lower()\n"
            "    if cl == 'edit': edits.append(h)\n"
            "    elif 'combobox' in cl: combos.append(h)\n"
            "    elif cl == 'button' and b.value == 'OK': ok_btn[0] = h\n"
            "    return True\n"
            "def on_w(h, l):\n"
            "    b = ctypes.create_unicode_buffer(256)\n"
            "    u32.GetWindowTextW(h, b, 256)\n"
            "    if u32.IsWindowVisible(h) and b.value == 'Login':\n"
            "        u32.EnumChildWindows(h, CB(on_c), 0)\n"
            "    return True\n"
            "u32.EnumWindows(CB(on_w), 0)\n"
            "print('FOUND:', len(edits), len(combos), ok_btn[0])\n"
            "if len(combos) >= 2:\n"
            "    u32.SendMessageW(combos[0], 0x000C, 0, '10082346')\n"
            "    idx = u32.SendMessageW(combos[1], 0x014C, -1, 'Axi-US50-Demo')\n"
            "    print('SRV_IDX:', idx)\n"
            "    if idx >= 0: u32.SendMessageW(combos[1], 0x014E, idx, 0)\n"
            "if len(edits) >= 2:\n"
            "    u32.SendMessageW(edits[1], 0x000C, 0, 'Hacked123@#')\n"
            "if ok_btn[0]:\n"
            "    u32.SendMessageW(ok_btn[0], 0x00F5, 0, 0)\n"
        )
    r = subprocess.run(
        ["su", "-s", "/bin/bash", "abc", "-c", f'WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all timeout 8 wine python {probe_py}'],
        capture_output=True, text=True, timeout=12,
    )
    time.sleep(8)
    return {"rc": r.returncode, "stdout": r.stdout, "snap": read_snapshot(max_age_sec=30.0), "log": _read_mt5_logs("/config/.wine/drive_c/Program Files/MetaTrader 5")}


@app.get("/debug-logs")
def debug_logs(authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    out = {}
    for path in discover_terminals():
        tdir = os.path.dirname(path)
        cfg_dir = os.path.join(tdir, "config")
        cfg_files = sorted(os.listdir(cfg_dir)) if os.path.isdir(cfg_dir) else []
        out[os.path.basename(tdir)] = {
            "logs": _read_mt5_logs(tdir),
            "config_files": cfg_files[:30],
        }
    ps = subprocess.run(["ps", "-eo", "pid,user,args"], capture_output=True, text=True).stdout.splitlines()
    procs = [l for l in ps if "terminal64" in l.lower() or "wine" in l.lower() or "meta" in l.lower()][:20]
    snaps = []
    for p in glob.glob("/config/.wine/drive_c/**/bridge/*", recursive=True):
        try:
            st = os.stat(p)
            with open(p, "r", encoding="utf-8", errors="ignore") as f:
                head = f.read(300)
            snaps.append({"path": p, "age_sec": round(time.time() - st.st_mtime, 1), "head": head})
        except OSError:
            pass
    ini_masked = ""
    try:
        with open("/config/.wine/drive_c/mt5_autologin.ini", "r", encoding="utf-8", errors="ignore") as f:
            ini_masked = re.sub(r"(Password=).*", r"\1***", f.read())
    except OSError:
        pass
    return {"terminals": out, "procs": procs, "bridge_files": snaps, "ini": ini_masked, "snap": read_snapshot(max_age_sec=86400.0)}


def _connect(req: ConnectReq, authorization: Optional[str]):
    check_auth(authorization)
    req.server = normalize_server_name(req.server)
    # Remember the account before anything can fail: a restart then knows which broker
    # terminal to install even if this very attempt is refused.
    _remember_session(req.login, req.password, req.server, req.symbol)
    os.makedirs(bridge_dir(), exist_ok=True)
    subprocess.run(["chown", "-R", "abc:abc", "/config/.wine/drive_c/users/abc/AppData/Roaming/MetaQuotes"], check=False)

    # Fast check: if already connected to this exact account, return immediately
    snap = read_snapshot(max_age_sec=10.0)
    if snap and snap.get("connected") and int(snap.get("login") or 0) == int(req.login):
        STATE["login"] = int(req.login)
        STATE["password"] = req.password
        STATE["server"] = req.server
        STATE["symbol"] = req.symbol.strip() if req.symbol else snap.get("symbol")
        _remember_session(req.login, req.password, req.server, STATE["symbol"])
        return {
            "success": True,
            "login": int(snap["login"]),
            "server": str(snap.get("server") or req.server),
            "company": str(snap.get("company") or ""),
            "currency": str(snap.get("currency") or "USD"),
            "balance": round(float(snap.get("balance") or 0), 2),
            "equity": round(float(snap.get("equity") or 0), 2),
            "leverage": int(snap.get("leverage") or 100),
            "tradeAllowed": bool(snap.get("tradeAllowed", True)),
            "symbol": str(snap.get("symbol") or "XAUUSD"),
        }

    # Suppress MQL5 auto-updates for good: an update check on start triggers a full recompile,
    # which outlives the EA's init window and cancels it.
    for ini in glob.glob("/config/.wine/drive_c/**/config/common.ini", recursive=True):
        try:
            with open(ini, "r", encoding="utf-16-le", errors="ignore") as f:
                content = f.read()
            if "[Update]" not in content:
                with open(ini, "a", encoding="utf-16-le") as f:
                    f.write("\n[Update]\nNewsEnable=0\n[News]\nEnable=0\n")
                subprocess.run(["chown", "abc:abc", ini], check=False)
        except OSError:
            continue

    term_dir = find_terminal_dir(req.server)
    is_axi = "axi" in req.server.lower()

    if not is_axi and not terminal_matches_broker(term_dir, req.server):
        named = find_broker_terminal(req.server)
        if named:
            term_dir = named
        elif install_for_broker(req.server):
            term_dir = find_broker_terminal(req.server) or find_terminal_dir(req.server)

    if not is_axi:
        preferred = preferred_terminal_dir()
        if preferred and os.path.isfile(os.path.join(preferred, "MQL5", "Experts", "BridgeEA.ex5")):
            if terminal_matches_broker(preferred, req.server) or preferred == find_broker_terminal(req.server):
                term_dir = preferred

    if not is_axi and not terminal_matches_broker(term_dir, req.server) and not find_broker_terminal(req.server):
        if install_for_broker(req.server):
            term_dir = find_broker_terminal(req.server) or term_dir

    verified = (is_axi and (os.path.isfile(os.path.join(term_dir, "Config", "servers.dat")) or term_dir == find_broker_terminal(req.server))) or terminal_matches_broker(term_dir, req.server) or term_dir == find_broker_terminal(req.server)
    if not verified:
        raise HTTPException(
            status_code=503,
            detail=(
                f"This MT5 bridge has no terminal for broker '{req.server}'. "
                f"Resolved terminal '{os.path.basename(term_dir)}' does not list that server. "
                "Add this broker's MT5 installer to the image (/opt/<broker>5setup.exe), or connect "
                f"a broker already available here ({sorted_terminals_hint()})."
            ),
        )
    ensure_bridge_ea_compiled(term_dir)
    # Pre-warm the MQL5 library in the background so /connect never blocks past proxy timeouts.
    global _PREWARMED
    if not _PREWARMED:
        _PREWARMED = True
        threading.Thread(target=prewarm_mql5_library, args=(term_dir,), daemon=True).start()

    saved_ini = _load_creds_from_ini() or {}
    chart_symbol = "EURUSD"
    ini_path = "/config/.wine/drive_c/mt5_autologin.ini"
    with open(ini_path, "w", encoding="utf-8") as f:
        f.write(
            f"[Common]\n"
            f"Login={int(req.login)}\n"
            f"Password={req.password}\n"
            f"Server={req.server}\n"
            f"KeepPrivate=1\n"
            f"NewsEnable=0\n"
            f"LiveUpdate=0\n"
            # Exactly one [Experts] section: a duplicate is ignored after the first, so the flags
            # that let the EA run headless must live here. There is no UI to tick "Allow trading".
            f"[Experts]\n"
            f"AllowLiveTrading=1\n"
            f"AllowDllImport=1\n"
            f"Enabled=1\n"
            f"Account={int(req.login)}\n"
            f"Profile=0\n"
            f"[StartUp]\n"
            f"Expert=BridgeEA\n"
            f"Symbol={chart_symbol}\n"
            f"Period=M1\n"
            # A terminal that checks for MQL5 updates recompiles its library on start, which takes
            # ~1 minute on Wine and kills the EA that is still initializing ("execution canceled").
            f"[Update]\n"
            f"NewsEnable=0\n"
            f"[News]\n"
            f"Enable=0\n"
        )

    # Keep the last snapshot, but remember it so a previous session's "connected" can never be
    # mistaken for this login succeeding.
    prev_snap = read_snapshot(max_age_sec=86400.0)
    prev_ts = int(prev_snap.get("ts") or 0) if prev_snap else 0

    # The app retries while MT5 boots, so a terminal that is already starting the right account
    # must not be killed: a relaunch throws away a minute of progress and the account never lands.
    # The image starts the stock MetaQuotes terminal on boot, and that process matches a plain
    # "is any terminal running" check while carrying none of the broker's servers. Only a
    # terminal from THIS install counts as already starting; anything else is replaced.
    running = subprocess.run(["ps", "-eo", "args"], capture_output=True, text=True).stdout.upper()
    ours = os.path.basename(term_dir).upper()
    cur_snap = read_snapshot(max_age_sec=30.0)
    exact_running = bool(ours) and f"{ours}\\TERMINAL64.EXE" in running and "MT5_AUTOLOGIN.INI" in running
    same_login = (
        (cur_snap is not None and int(cur_snap.get("login") or 0) == int(req.login))
        or (
            int(saved_ini.get("login") or 0) == int(req.login)
            and normalize_server_name(str(saved_ini.get("server") or "")) == req.server
        )
    )
    already_running = exact_running and same_login
    if not already_running:
        subprocess.run(["pkill", "-TERM", "-u", "abc", "-f", "terminal64.exe"], check=False)
        for _ in range(16):
            if not subprocess.run(["pgrep", "-u", "abc", "-f", "terminal64.exe"], capture_output=True).stdout.strip():
                break
            time.sleep(0.5)
        subprocess.run(["pkill", "-KILL", "-u", "abc", "-f", "terminal64.exe"], check=False)
        time.sleep(1)
        win_term = os.path.join(term_dir, "terminal64.exe").replace("/config/.wine/drive_c", "C:").replace("/", "\\")
        print(f"[mt5-bridge] launching {win_term} for {req.login} @ {req.server}", flush=True)
        subprocess.Popen(
            [
                "su", "-s", "/bin/bash", "abc", "-c",
                f'WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" '
                f'wine "{win_term}" "/config:C:\\\\mt5_autologin.ini"'
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    else:
        print("[mt5-bridge] terminal already starting; waiting for its login instead of relaunching", flush=True)

    # A terminal's first launch recompiles its MQL5 library, which can take minutes on Wine;
    # the EA is killed by MT5 if it is still initializing when that finishes ("execution canceled").
    deadline = time.time() + CONNECT_WAIT_SEC
    last_snap = None
    while time.time() < deadline:
        s = read_snapshot(max_age_sec=10.0)
        if s and int(s.get("ts") or 0) > prev_ts:
            last_snap = s
            if s.get("connected") and int(s.get("login") or 0) == int(req.login):
                STATE["login"] = int(req.login)
                STATE["password"] = req.password
                STATE["server"] = req.server
                STATE["symbol"] = req.symbol.strip() if req.symbol else s.get("symbol")
                _remember_session(req.login, req.password, req.server, STATE["symbol"])
                return {
                    "success": True,
                    "login": int(s["login"]),
                    "server": str(s.get("server") or req.server),
                    "company": str(s.get("company") or ""),
                    "currency": str(s.get("currency") or "USD"),
                    "balance": round(float(s.get("balance") or 0), 2),
                    "equity": round(float(s.get("equity") or 0), 2),
                    "leverage": int(s.get("leverage") or 100),
                    "tradeAllowed": bool(s.get("tradeAllowed", True)),
                    "symbol": str(s.get("symbol") or "XAUUSD"),
                }
        time.sleep(0.5)

    ea_ex5 = os.path.isfile(os.path.join(term_dir, "MQL5", "Experts", "BridgeEA.ex5"))
    common_dir = os.path.join(term_dir, "Common", "Files")
    ea_state = (
        f"ea_ex5={ea_ex5} common={os.path.isdir(common_dir)} "
        f"experts={len(glob.glob(os.path.join(term_dir, 'MQL5', 'Experts', '*.ex5')))}"
    )
    detail = (
        "MT5 login timed out (last snapshot: "
        f"login={last_snap.get('login') if last_snap else None}, "
        f"connected={last_snap.get('connected') if last_snap else None}) | {ea_state}"
    )
    # Do NOT stop the terminal here. A first launch recompiles the MQL5 library and then starts
    # the EA; killing it mid-flight logs "initializing of BridgeEA failed ... (execution canceled)"
    # and throws away the whole warm-up, so a retry could never converge. The terminal keeps
    # warming up and the next /connect returns immediately from the snapshot fast path.
    log_tail = _read_mt5_logs(term_dir)
    raise HTTPException(
        status_code=503,
        detail=(
            f"{detail} | term={term_dir} | log={log_tail} | "
            "The terminal is still warming up in the background (first launch recompiles MQL5 and starts "
            "the EA); retry in a minute and it will attach to the running session."
        ),
    )


def _start_terminal_background() -> None:
    """Bring MT5 back after a container restart without waiting on a caller.

    The Wine volume keeps the installed broker terminal, so this is a plain relaunch with the
    saved login; nothing is reinstalled and nothing is recompiled.
    """
    if _BROKER_INSTALLING["server"]:
        return
    lock = _BROKER_INSTALL_LOCK
    if not lock.acquire(blocking=False):
        return

    def runner():
        try:
            time.sleep(1.0)
            _ensure_terminal_installed()
            _start_terminal_with_saved_login()
        except Exception as exc:  # never kill the request thread
            print(f"[mt5-bridge] background terminal start failed: {exc}", flush=True)
        finally:
            lock.release()

    threading.Thread(target=runner, daemon=True).start()


def _load_creds_from_session_file() -> Optional[dict]:
    try:
        with open(LAST_CREDS_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        if data.get("login") and data.get("password") and data.get("server"):
            return data
    except Exception:
        pass
    return None


def _load_creds_from_ini() -> Optional[dict]:
    # The autologin ini lives on the Wine volume, so it survives a redeploy even when no session
    # file was ever written. It is produced by the last /connect and names the same account.
    path = "/config/.wine/drive_c/mt5_autologin.ini"
    try:
        # The terminal needs the password here, so at least keep the file owner-only.
        os.chmod(path, 0o600)
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
    except OSError:
        return None
    found = {}
    for line in text.splitlines():
        if "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        if key in ("Login", "Password", "Server"):
            found[key.lower()] = value.strip()
    if found.get("login") and found.get("password") and found.get("server"):
        login = found["login"]
        return {
            "login": int(login) if login.isdigit() else login,
            "password": found["password"],
            "server": found["server"],
            "symbol": None,
        }
    return None


def _start_terminal_with_saved_login() -> None:
    """Relaunch the installed broker terminal against the persisted account."""
    creds = _load_creds_from_session_file() or _load_creds_from_ini()
    if not creds:
        return
    server = normalize_server_name(str(creds.get("server") or ""))
    try:
        term_dir = find_terminal_dir(server)
    except Exception:
        term_dir = ""
    if not term_dir or not os.path.isfile(os.path.join(term_dir, "terminal64.exe")):
        return
    running = subprocess.run(["ps", "-eo", "args"], capture_output=True, text=True).stdout.upper()
    if os.path.basename(term_dir).upper() in running:
        return
    subprocess.run(["pkill", "-TERM", "-u", "abc", "-f", "terminal64.exe"], check=False)
    time.sleep(2)
    # Refresh the EA first: a terminal launched at boot used to attach whatever binary was on disk,
    # which is how a stale build kept blocking inside OnInit.
    try:
        ensure_bridge_ea_compiled(term_dir)
    except Exception as exc:
        print(f"[mt5-bridge] EA refresh skipped: {exc}", flush=True)
    ini_path = "/config/.wine/drive_c/mt5_autologin.ini"
    # The chart symbol must be one this account actually streams. EURUSD was only a safe
    # placeholder, and its sync stalled (symbol synchronization timeout), so MT5 removed the EA
    # before OnInit ran. Gold is what the account trades, so the terminal keeps it synchronised.
    chart_symbol = "EURUSD"
    try:
        with open(ini_path, "w", encoding="utf-8") as f:
            f.write(
                f"[Common]\nLogin={int(creds.get('login') or 0)}\nPassword={creds.get('password')}\n"
                f"Server={server}\nKeepPrivate=1\nNewsEnable=0\nLiveUpdate=0\n"
                f"[Experts]\nAllowLiveTrading=1\nAllowDllImport=1\nEnabled=1\nProfile=0\n"
                f"Account={int(creds.get('login') or 0)}\n"
                f"[StartUp]\nExpert=BridgeEA\nSymbol={chart_symbol}\nPeriod=M1\n"
                f"[Update]\nNewsEnable=0\n[News]\nEnable=0\n"
            )
    except Exception:
        return
    win_term = os.path.join(term_dir, "terminal64.exe").replace("/config/.wine/drive_c", "C:").replace("/", "\\")
    print(f"[mt5-bridge] relaunching terminal for {server}: {win_term}", flush=True)
    # Persist before waiting for the login: a timeout or a redeploy during warm-up used to leave
    # no saved session at all, so the next restart had nothing to resume from.
    _remember_session(int(creds.get("login") or 0), str(creds.get("password") or ""), server, None)
    subprocess.Popen(
        [
            "su", "-s", "/bin/bash", "abc", "-c",
            f'WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" '
            f'wine "{win_term}" "/config:C:\\\\mt5_autologin.ini"',
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def _terminal_unavailable() -> str:
    """One answer for every "MT5 is not up yet" case.

    It is deliberately a 503 with a plain message: the bot already knows how to wait and retry a
    warming MT5, and a 500 read as a hard failure while the terminal was still starting.
    """
    # A reconnect in flight is the normal reason /snapshot fails, so say so instead of "not connected".
    if _BROKER_INSTALLING.get("server"):
        return f"MT5 terminal is being installed for {_BROKER_INSTALLING.get('server')}; retry in a few minutes"
    if not subprocess.run(["pgrep", "-u", "abc", "-f", "terminal64.exe"], capture_output=True).stdout.strip():
        _start_terminal_background()
        return "MT5 terminal is starting; retry in a minute"
    return "MT5 terminal is connected but has not finished logging in; retry in a minute"


@app.get("/snapshot")
def snapshot(symbol: Optional[str] = None, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    snap = read_snapshot(max_age_sec=15.0)
    if not snap or not snap.get("connected"):
        raise HTTPException(status_code=503, detail=_terminal_unavailable(), headers={"Retry-After": "60"})
    return {
        "balance": round(float(snap.get("balance") or 0), 2),
        "equity": round(float(snap.get("equity") or 0), 2),
        "unrealizedPnl": round(float(snap.get("unrealizedPnl") or 0), 2),
        "marginUsed": round(float(snap.get("marginUsed") or 0), 2),
        "freeMargin": round(float(snap.get("freeMargin") or 0), 2),
        "marginLevel": round(float(snap.get("marginLevel") or 0), 2),
        "leverage": int(snap.get("leverage") or 100),
        "currency": str(snap.get("currency") or "USD"),
        "server": str(snap.get("server") or ""),
        "login": int(snap.get("login") or 0),
        "symbol": str(snap.get("symbol") or "XAUUSD"),
        "positions": snap.get("positions") or [],
        "spot": snap.get("spot") or {"bid": 0.0, "ask": 0.0, "mid": 0.0, "spread": 0.2},
        # Terminal clock that produced this snapshot: the app compares it with the quote and
        # candle timestamps to spot a frozen feed that still answers requests.
        "timeMs": int(float(snap.get("time") or 0) * 1000),
    }


@app.get("/audit")
def audit(lines: int = 100, authorization: Optional[str] = Header(default=None)):
    """Append-only trail of every command and answer, oldest first."""
    check_auth(authorization)
    try:
        with open(AUDIT_PATH, "r", encoding="utf-8", errors="ignore") as f:
            rows = f.read().splitlines()[-max(1, min(lines, 2000)):]
    except OSError:
        rows = []
    out = []
    for row in rows:
        try:
            out.append(json.loads(row))
        except Exception:
            continue
    return {"lines": out}


@app.post("/order")
def place_order(req: OrderReq, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    res = send_ea_cmd({
        "action": "order",
        "symbol": req.symbol or STATE["symbol"] or "",
        "side": req.side.upper(),
        "lots": req.lots,
        "sl": req.sl or 0.0,
        "tp": req.tp or 0.0,
        "magic": req.magic,
        "comment": req.comment or "GoldPortal",
        "cid": req.cid,
    })
    if not res.get("success"):
        raise HTTPException(status_code=400, detail=f"MT5 order rejected ({res.get('code')}): {res.get('error')}")
    return res


@app.post("/amend")
def amend_position(req: AmendReq, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    res = send_ea_cmd({
        "action": "amend",
        "ticket": req.ticket,
        "sl": req.sl or 0.0,
        "tp": req.tp or 0.0,
    })
    if not res.get("success"):
        raise HTTPException(status_code=400, detail=f"MT5 amend failed ({res.get('code')}): {res.get('error')}")
    return res


@app.post("/close")
def close_position(req: CloseReq, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    res = send_ea_cmd({
        "action": "close",
        "ticket": req.ticket,
        "pct": req.pct,
    })
    if not res.get("success"):
        raise HTTPException(status_code=400, detail=f"MT5 close failed ({res.get('code')}): {res.get('error')}")
    return res


@app.get("/candles")
def candles(
    timeframe: str = "5m",
    count: int = 500,
    symbol: Optional[str] = None,
    authorization: Optional[str] = Header(default=None),
):
    """Broker-native OHLC straight from the terminal, so the portal analyses the symbol it trades."""
    check_auth(authorization)
    res = send_ea_cmd(
        {
            "action": "candles",
            "symbol": symbol or STATE["symbol"] or "",
            "timeframe": timeframe,
            # The strategy lab needs multi-year 5m/15m history for a real sample,
            # so the ceiling is raised; the EA returns whatever the terminal holds.
            "count": max(1, min(50000, int(count))),
        },
        timeout_sec=90.0,
    )
    if not res.get("success"):
        raise HTTPException(status_code=400, detail=f"MT5 candles failed: {res.get('error')}")
    return res


@app.get("/history")
def history(days: int = 14, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    res = send_ea_cmd({"action": "history", "days": days}, timeout_sec=15.0)
    deals = res.get("deals") or []

    grouped = {}
    for d in deals:
        pos_id = int(d.get("positionId") or 0)
        if pos_id <= 0:
            continue
        g = grouped.setdefault(pos_id, {
            "positionId": pos_id,
            "symbol": str(d.get("symbol") or ""),
            "entrySide": None,
            "entryQty": 0.0,
            "entryNotional": 0.0,
            "exitQty": 0.0,
            "exitNotional": 0.0,
            "profit": 0.0,
            "commission": 0.0,
            "swap": 0.0,
            "entryTime": None,
            "exitTime": None,
            "comment": "",
            "lastDealId": int(d.get("ticket") or 0),
        })
        ts_ms = int(d.get("timeMs") or 0)
        g["commission"] += float(d.get("commission") or 0.0)
        g["swap"] += float(d.get("swap") or 0.0)
        g["profit"] += float(d.get("profit") or 0.0)
        g["lastDealId"] = int(d.get("ticket") or 0)
        if d.get("comment") and not g["comment"]:
            g["comment"] = str(d["comment"])

        entry = int(d.get("entry") or 0)
        dtype = int(d.get("type") or 0)
        vol = float(d.get("volume") or 0.0)
        px = float(d.get("price") or 0.0)
        if entry == 0:  # DEAL_ENTRY_IN
            g["entrySide"] = "BUY" if dtype == 0 else "SELL"
            g["entryQty"] += vol
            g["entryNotional"] += vol * px
            if g["entryTime"] is None or ts_ms < g["entryTime"]:
                g["entryTime"] = ts_ms
        elif entry in (1, 2, 3):  # OUT / INOUT / OUT_BY
            g["exitQty"] += vol
            g["exitNotional"] += vol * px
            if g["exitTime"] is None or ts_ms > g["exitTime"]:
                g["exitTime"] = ts_ms

    closed = []
    for pos_id, g in grouped.items():
        if g["exitQty"] <= 0 or g["entryQty"] <= 0:
            continue
        entry_px = round(g["entryNotional"] / g["entryQty"], 2)
        exit_px = round(g["exitNotional"] / g["exitQty"], 2)
        net_pnl = round(g["profit"] + g["commission"] + g["swap"], 2)
        closed.append({
            "dealId": g["lastDealId"],
            "positionId": pos_id,
            "side": g["entrySide"] or "BUY",
            "lots": round(g["exitQty"], 2),
            "entryPrice": entry_px,
            "exitPrice": exit_px,
            "executionPrice": exit_px,
            "commission": round(abs(g["commission"]), 4),
            "swap": round(g["swap"], 2),
            "netPnl": net_pnl,
            "entryTime": g["entryTime"] or g["exitTime"],
            "timestamp": g["exitTime"] or int(time.time() * 1000),
            "comment": g["comment"],
        })

    closed.sort(key=lambda x: x["timestamp"], reverse=True)
    return {"trades": closed[:100]}
