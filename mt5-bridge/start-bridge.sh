#!/bin/bash
# The bridge owns the MT5 terminal lifecycle. A generic container that also launches terminals
# (e.g. a base image's autologin/mt5setup path) fights this script for the Wine session and can
# recompile the stock MQL5 library instead, which kills BridgeEA while it is initializing.

INI="/config/.wine/drive_c/mt5_autologin.ini"
SIZE_STAMP="/config/.skel_size"

find_terminal() {
  # Prefer the broker install that hosts BridgeEA and the profile we persist.
  local wanted
  wanted=$(grep -m1 "^Server=" "$INI" 2>/dev/null | cut -d= -f2- | tr -d "\r")
  for exe in /config/.wine/drive_c/Program\ Files/*/terminal64.exe /config/.wine/drive_c/Program\ Files/terminal64.exe; do
    [ -f "$exe" ] || continue
    local dir; dir=$(dirname "$exe")
    if [ -f "$dir/MQL5/Experts/BridgeEA.ex5" ]; then
      if [ -n "$wanted" ] && [ -d "$dir/bases/$wanted" ]; then echo "$exe"; return; fi
    fi
  done
  for exe in /config/.wine/drive_c/Program\ Files/*/terminal64.exe /config/.wine/drive_c/Program\ Files/terminal64.exe; do
    [ -f "$exe" ] || continue
    local dir; dir=$(dirname "$exe")
    case "$dir" in *"/Program Files/MetaTrader 5") continue ;; esac
    echo "$exe"; return
  done
}

skel_size() {
  local d="/config/.wine/drive_c/users/abc/AppData/Roaming/MetaQuotes/Terminal"
  local hashes
  hashes=$(ls "$d" 2>/dev/null | grep -E "^[0-9A-F]{32}$" || true)
  if [ -z "$hashes" ]; then echo 0; return; fi
  du -sc $d/$hashes 2>/dev/null | tail -1 | cut -f1
}

wait_initial_autologin() {
  # A terminal started by the base image holds the Wine session and keeps our own launch out.
  # Wait for it to finish its first login (snapshot appears), then take over deliberately.
  local i
  for i in $(seq 1 120); do
    if find /config/.wine/drive_c -maxdepth 7 -name snapshot.json -path "*bridge*" -newer "$INI" 2>/dev/null | grep -q .; then
      echo "[mt5-bridge] initial terminal reports a live snapshot"
      return
    fi
    sleep 3
  done
  echo "[mt5-bridge] no initial snapshot after wait; taking over anyway"
}

echo "[mt5-bridge] Starting FastAPI MT5 BridgeEA server on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

(
  # Give the base image a clean run at its own login, then own the session ourselves.
  wait_initial_autologin
  sleep 5
  size1=$(skel_size)
  echo "[mt5-bridge] skeleton size after base launch: $size1"
  pkill -TERM -u abc -f terminal64.exe 2>/dev/null || true
  sleep 4
  pkill -9 -u abc -f terminal64.exe 2>/dev/null || true
  pkill -TERM -u abc -f mt5setup.exe 2>/dev/null || true
  pkill -9 -u abc -f mt5setup.exe 2>/dev/null || true
  sleep 2

  EXE=$(find_terminal)
  if [ -z "$EXE" ]; then
    echo "[mt5-bridge] no terminal installed yet; leaving login to the API"
    exit 0
  fi
  if [ ! -f "$INI" ]; then
    echo "[mt5-bridge] no persisted login yet; leaving login to the API"
    exit 0
  fi
  WIN_EXE="C:$(echo "$EXE" | sed "s#^/config/.wine/drive_c##" | tr "/" "\\")"
  echo "[mt5-bridge] launching broker terminal: $WIN_EXE"
  su -s /bin/bash abc -c "WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES=\"mscoree,mshtml=\" wine \"$WIN_EXE\" /portable \"/config:C:\\\\mt5_autologin.ini\"" &
  sleep 45
  size2=$(skel_size)
  echo "[mt5-bridge] skeleton size after our launch: $size2"
  # A terminal recompiling the stock library rewrites huge skeleton caches; ours only adds bars.
  if [ "${size2:-0}" -gt $(( ${size1:-0} * 2 + 8000 )) ]; then
    echo "[mt5-bridge] unexpected skeleton growth; killing the terminal to avoid a stuck EA"
    pkill -TERM -u abc -f terminal64.exe 2>/dev/null || true
  fi
  echo "$(date -u +%H:%M:%S) $EXE" > /config/.bridge_exe
) &

# s6-overlay /init MUST run as PID 1
exec /init