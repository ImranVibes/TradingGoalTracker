"""
Local Quotex Execution & Data Bridge
Runs on 127.0.0.1:8766 using aiohttp + pyquotex (unofficial Quotex API).

Independent from the Deriv and Pocket Option bridges. Uses an SSID session token
(DEMO or REAL) and keeps the WebSocket alive with an automatic reconnect loop.

Endpoints:
  GET  /health
  POST /connect            { ssid, accountMode }
  POST /disconnect
  POST /switch-mode        { accountMode }
  GET  /assets
  GET  /payouts
  GET  /candles?asset=&timeframe=60&count=100
  GET  /history?asset=&lookbackDays=5&period=60
  POST /trade              { asset, amount, direction, durationSec }
  GET  /orders
"""

import asyncio
import os
import re
import sys
import tempfile
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Dict, List, Optional
from urllib.parse import unquote

from aiohttp import web

# pyquotex writes `session.json` into the current working directory at import/connect
# time (its config.base_dir = Path.cwd()). In the container cwd is /app, owned by root,
# so that raises `[Errno 13] Permission denied: '/app/session.json'`. Switch to a writable
# temp directory BEFORE importing pyquotex so the session store lands in /tmp.
_BRIDGE_DATA_DIR = os.path.join(tempfile.gettempdir(), "quotex_bridge_session")
try:
    os.makedirs(_BRIDGE_DATA_DIR, exist_ok=True)
    os.chdir(_BRIDGE_DATA_DIR)
except Exception:
    pass

try:
    from pyquotex.stable_api import Quotex
    from pyquotex.qxtypes import ReconnectPolicy
    from pyquotex.utils.account_type import AccountType
except Exception as _imp_exc:  # pragma: no cover - surfaced to the user through /health
    Quotex = None  # type: ignore
    ReconnectPolicy = None  # type: ignore
    AccountType = None  # type: ignore
    _IMPORT_ERROR = str(_imp_exc)
else:
    _IMPORT_ERROR = ""

HOST = os.environ.get("QX_BRIDGE_HOST", "127.0.0.1")
PORT = int(os.environ.get("QX_BRIDGE_PORT", "8766"))

BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

_CURRENCIES = {
    "USD", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "NZD", "TRY", "ZAR",
    "MXN", "SEK", "NOK", "PLN", "HUF", "CNH", "HKD", "SGD", "DKK", "RUB",
    "INR", "BRL", "ARS", "CLP", "THB", "IDR",
}
_FX_RE = re.compile(r"^([A-Z]{3})([A-Z]{3})$")


def classify_asset(symbol: str, name: str = "") -> tuple[str, bool]:
    """Return (category, isOtc) for a Quotex asset."""
    raw = (symbol or "").strip()
    low = raw.lower()
    nm = (name or "").lower()
    is_otc = "_otc" in low or low.endswith("-otc") or "(otc)" in nm or " otc" in nm
    base = re.sub(r"(_otc|-otc)$", "", raw, flags=re.IGNORECASE).upper()
    if re.match(r"^[A-Z0-9.\- ]+$", base) and any(
        k in base for k in ("XAU", "XAG", "XPT", "XPD", "UKOIL", "USOIL", "NGAS", "GOLD", "SILVER")
    ):
        return "COMMODITY", is_otc
    if any(k in base for k in ("BTC", "ETH", "LTC", "XRP", "ADA", "DOGE", "SOL", "BNB", "DOT", "LINK", "AVAX", "TON")):
        return "CRYPTO", is_otc
    m = _FX_RE.match(base)
    if m and m.group(1) in _CURRENCIES and m.group(2) in _CURRENCIES:
        return "FOREX", is_otc
    if any(k in base for k in ("SP500", "SPX", "NASDAQ", "NDX", "DJI", "US30", "US100", "GER", "UK100", "JP225", "AUS200", "FRA", "EU50", "HK50", "INDEX")):
        return "INDEX", is_otc
    if any(k in base for k in ("AAPL", "TSLA", "AMZN", "GOOG", "META", "MSFT", "NFLX", "NVDA", "INTC", "FB")):
        return "STOCK", is_otc
    return ("OTC" if is_otc else "OTHER"), is_otc


def _num(value: Any, default: float = 0.0) -> float:
    try:
        if value is None:
            return default
        if isinstance(value, bool):
            return 1.0 if value else 0.0
        if isinstance(value, (int, float)):
            return float(value)
        m = re.search(r"-?\d+(?:\.\d+)?", str(value))
        return float(m.group(0)) if m else default
    except Exception:
        return default


def ssid_candidates(raw: str) -> List[str]:
    """Accept a bare ssid, a cookie paste, or a WebSocket authorization line/JSON.

    Examples that all work:
      ZQf0hihMZNyIpnCb5JXLg4bDCbNJEEFgVn3WB1Y4
      ssid=ZQf0...; other=value
      42["authorization",{"session":"ZQf0...","isDemo":0,"tournamentId":0}]
      {"session":"ZQf0...","isDemo":1}
    """
    s = (raw or "").strip().strip('"').strip("'")
    m = re.search(r'["\']session["\']\s*:\s*["\']([^"\']+)["\']', s)
    if m:
        s = m.group(1).strip()
    else:
        m = re.search(r"(?i)(?:^|[;\s])ssid=([^;]+)", s)
        if m and (";" in s or "=" in s[:16]):
            s = m.group(1).strip().strip('"').strip("'")
    out = [s] if s else []
    if "%" in s:
        try:
            decoded = unquote(s)
            if decoded and decoded not in out:
                out.append(decoded)
        except Exception:
            pass
    return out


def _is_open_flag(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    s = str(value).strip().lower()
    if s in ("", "0", "false", "no", "closed", "close"):
        return False
    return True


def normalize_candle(c: Any) -> Optional[Dict[str, Any]]:
    """Accept dict candles from pyquotex (or raw arrays) and return our shape."""
    if isinstance(c, dict):
        t = c.get("time", c.get("timestamp", c.get("from", c.get("t"))))
        o = c.get("open")
        h = c.get("high")
        l = c.get("low")
        cl = c.get("close")
    elif isinstance(c, (list, tuple)) and len(c) >= 5:
        t, o, cl, h, l = c[0], c[1], c[2], c[3], c[4]
    else:
        return None
    try:
        ts = int(float(t))
        close = float(cl)
        if not ts or close <= 0:
            return None
        op = float(o) if o is not None else close
        hi = float(h) if h is not None else close
        lo = float(l) if l is not None else close
        return {
            "time": ts,
            "open": op if op > 0 else close,
            "high": hi if hi > 0 else close,
            "low": lo if lo > 0 else close,
            "close": close,
            "volume": _num(c.get("volume") if isinstance(c, dict) else None, 0.0),
        }
    except Exception:
        return None


class BridgeState:
    def __init__(self) -> None:
        self.client: Optional[Any] = None
        self.connected: bool = False
        self.connecting: bool = False
        self.account_mode: str = "DEMO"
        self.raw_ssid: str = ""
        self.last_error: Optional[str] = None
        self.connected_at: Optional[float] = None
        self.balance: float = 0.0
        self.currency: str = "USD"
        self.orders: List[Dict[str, Any]] = []
        self.logs: List[Dict[str, Any]] = []
        self.instruments: List[Any] = []
        self.instruments_at: float = 0.0
        self.payouts: Dict[str, Dict[str, Any]] = {}
        self.candle_cache: Dict[tuple[str, int, int], tuple[float, List[Dict[str, Any]]]] = {}
        self._lock = asyncio.Lock()
        self._reconnect_at: float = 0.0
        self._reconnect_attempts: int = 0
        self._monitor_task: Optional[asyncio.Task] = None
        self._last_balance_poll: float = 0.0

    # ------------------------------------------------------------------ logs
    def add_log(self, level: str, message: str) -> None:
        entry = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": level,
            "message": message,
        }
        self.logs.insert(0, entry)
        if len(self.logs) > 100:
            self.logs = self.logs[:100]

    # ------------------------------------------------------------- connection
    def _make_client(self, ssid: str, mode: str) -> Any:
        if Quotex is None:
            raise RuntimeError(
                "pyquotex is not installed. Run: pip install git+https://github.com/cleitonleonel/pyquotex.git "
                f"({_IMPORT_ERROR})"
            )
        data_dir = os.path.join(tempfile.gettempdir(), "quotex_bridge_session")
        os.makedirs(data_dir, exist_ok=True)
        try:
            os.chdir(data_dir)
        except Exception:
            pass
        # A per-instance session store stops two accounts from overwriting each other.
        store = os.path.join(data_dir, f"session_{uuid.uuid4().hex[:8]}.json")
        try:
            policy = ReconnectPolicy(max_attempts=0) if ReconnectPolicy else None
        except Exception:
            policy = None
        client = Quotex(
            email="",
            password="",
            lang="en",
            user_agent=BROWSER_UA,
            root_path=data_dir,
            user_data_dir=store,
            reconnect_policy=policy,
        )
        client.set_session(user_agent=BROWSER_UA, ssid=ssid)
        if AccountType is not None:
            client.account_is_demo = AccountType.DEMO if mode == "DEMO" else AccountType.REAL
        return client

    async def _safe_close(self, client: Any) -> None:
        if client is None:
            return
        try:
            await asyncio.wait_for(client.close(), timeout=5.0)
        except Exception:
            pass

    async def _connect_client(self, ssid: str, mode: str) -> Any:
        client = self._make_client(ssid, mode)
        try:
            ok, reason = await asyncio.wait_for(client.connect(), timeout=30.0)
            if not ok:
                raise RuntimeError(str(reason or "Quotex rejected the connection"))
            alive = False
            try:
                alive = bool(await asyncio.wait_for(client.check_connect(), timeout=8.0))
            except Exception:
                alive = False
            if not alive:
                raise RuntimeError("Quotex WebSocket did not authorize (SSID expired or invalid)")
        except Exception:
            await self._safe_close(client)
            raise
        return client

    async def connect(self, ssid: str, account_mode: str = "DEMO") -> Dict[str, Any]:
        async with self._lock:
            candidates = ssid_candidates(ssid or "")
            if not candidates:
                raise ValueError("SSID is required")
            mode = (account_mode or "DEMO").upper()
            if mode not in ("DEMO", "REAL"):
                raise ValueError("accountMode must be DEMO or REAL")

            prev = (self.client, self.connected, self.account_mode, self.raw_ssid)
            self.connecting = True
            self.last_error = None
            try:
                client = None
                working_ssid = candidates[0]
                last_exc: Optional[Exception] = None
                for cand in candidates:
                    try:
                        client = await self._connect_client(cand, mode)
                        working_ssid = cand
                        last_exc = None
                        break
                    except Exception as cand_exc:
                        last_exc = cand_exc
                        if len(candidates) > 1:
                            self.add_log("WARN", f"SSID format attempt failed: {cand_exc}")
                if client is None:
                    raise last_exc or RuntimeError("Quotex connection failed")
                if prev[0] is not None:
                    await self._safe_close(prev[0])

                self.client = client
                self.connected = True
                self.account_mode = mode
                self.raw_ssid = working_ssid
                self.connected_at = time.time()
                self._reconnect_attempts = 0
                self.instruments = []
                self.instruments_at = 0.0
                self.candle_cache.clear()

                try:
                    self.balance = float(await asyncio.wait_for(client.get_balance(), timeout=8.0))
                except Exception as exc:
                    self.add_log("WARN", f"Connected, balance fetch pending: {exc}")

                try:
                    await self.refresh_instruments()
                except Exception as exc:
                    self.add_log("WARN", f"Connected, asset list pending: {exc}")

                self.add_log(
                    "SUCCESS",
                    f"Connected to Quotex ({mode}) · Balance ${self.balance:.2f} {self.currency}",
                )
                self.connecting = False
                return self.snapshot()
            except Exception as exc:
                err_msg = str(exc) or type(exc).__name__
                self.last_error = err_msg
                self.client, self.connected, self.account_mode, self.raw_ssid = prev
                self.add_log("ERROR", f"Connection failed ({mode}): {err_msg}")
                raise RuntimeError(err_msg) from exc
            finally:
                self.connecting = False

    async def disconnect(self, silent: bool = False) -> None:
        was_active = self.client is not None or self.connected
        client = self.client
        self.client = None
        self.connected = False
        self.connected_at = None
        self.instruments = []
        self.instruments_at = 0.0
        self.candle_cache.clear()
        await self._safe_close(client)
        if was_active and not silent:
            self.add_log("INFO", "Disconnected from Quotex")

    async def reconnect(self) -> bool:
        """Rebuild the WebSocket session using the stored SSID."""
        if not self.raw_ssid:
            return False
        now = time.time()
        backoff = min(30.0, 2.0 * max(1, self._reconnect_attempts))
        if now - self._reconnect_at < backoff:
            return False
        self._reconnect_at = now
        async with self._lock:
            if self.connected and self.client is not None:
                return True
            try:
                self._reconnect_attempts += 1
                self.add_log("WARN", f"Reconnecting to Quotex (attempt {self._reconnect_attempts})…")
                old = self.client
                client = await self._connect_client(self.raw_ssid, self.account_mode)
                if old is not None:
                    await self._safe_close(old)
                self.client = client
                self.connected = True
                self.last_error = None
                self._reconnect_attempts = 0
                self.candle_cache.clear()
                self.add_log("SUCCESS", f"Reconnected to Quotex ({self.account_mode})")
                return True
            except Exception as exc:
                self.last_error = str(exc) or type(exc).__name__
                self.client = None
                self.connected = False
                self.add_log("ERROR", f"Reconnect failed: {self.last_error}")
                return False

    async def is_alive(self) -> bool:
        if self.client is None or not self.connected:
            return False
        try:
            return bool(await asyncio.wait_for(self.client.check_connect(), timeout=4.0))
        except Exception:
            return False

    async def ensure_client(self) -> Any:
        if await self.is_alive():
            return self.client
        if self.client is not None and self.connected:
            self.add_log("WARN", "Quotex connection dropped — rebuilding session…")
            self.connected = False
        if not self.raw_ssid:
            raise RuntimeError("Not connected to Quotex. Connect your SSID first.")
        if not await self.reconnect():
            raise RuntimeError(self.last_error or "Quotex is not connected")
        return self.client

    async def call(self, fn: Callable[[Any], Awaitable[Any]], timeout: float = 20.0) -> Any:
        """Run fn(client) with one automatic reconnect + retry on a dead session."""
        client = await self.ensure_client()
        try:
            return await asyncio.wait_for(fn(client), timeout=timeout)
        except asyncio.TimeoutError as exc:
            raise RuntimeError("Quotex request timed out") from exc
        except Exception as exc:
            msg = str(exc).lower()
            transient = any(
                k in msg
                for k in ("not connected", "timeout", "websocket", "closed", "reconnect", "connection", "not authorized")
            )
            if not transient:
                raise
            self.add_log("WARN", f"Quotex request failed ({exc}) — reconnecting and retrying once")
            if self.client is not None and self.connected:
                self.connected = False
            await self.reconnect()
            client = await self.ensure_client()
            try:
                return await asyncio.wait_for(fn(client), timeout=timeout)
            except asyncio.TimeoutError as exc2:
                raise RuntimeError("Quotex request timed out") from exc2

    # -------------------------------------------------------------- keepalive
    def start_monitor(self) -> None:
        if self._monitor_task is None or self._monitor_task.done():
            self._monitor_task = asyncio.create_task(self._monitor_loop())

    async def _monitor_loop(self) -> None:
        while True:
            try:
                await asyncio.sleep(12)
                if not self.raw_ssid:
                    continue
                if not await self.is_alive():
                    if self.connected:
                        self.connected = False
                    # Back off exponentially when Quotex keeps refusing.
                    backoff = min(60.0, 2.0 * (2 ** min(self._reconnect_attempts, 4)))
                    if time.time() - self._reconnect_at >= backoff:
                        await self.reconnect()
                    continue
                # Keep the balance fresh.
                now = time.time()
                if now - self._last_balance_poll >= 8.0:
                    self._last_balance_poll = now
                    try:
                        self.balance = float(await asyncio.wait_for(self.client.get_balance(), timeout=5.0))
                    except Exception:
                        pass
            except asyncio.CancelledError:
                return
            except Exception:
                continue

    # ------------------------------------------------------------- instruments
    def _build_asset_items(self, instruments: List[Any]) -> List[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        seen = set()
        for i in instruments or []:
            try:
                if not isinstance(i, (list, tuple)) or len(i) < 6:
                    continue
                symbol = str(i[1] or "").strip()
                if not symbol or symbol in seen:
                    continue
                seen.add(symbol)
                name = re.sub(r"\s+", " ", str(i[2] or symbol).replace("\n", " ")).strip()
                payouts = []
                for idx in (5, 18):
                    if len(i) > idx:
                        v = _num(i[idx], 0.0)
                        if 1 <= v <= 100:
                            payouts.append(v)
                for idx in (-9, -8, -7):
                    if len(i) >= abs(idx):
                        v = _num(i[idx], 0.0)
                        if 1 <= v <= 100:
                            payouts.append(v)
                payout = max(payouts) if payouts else 0.0
                is_open = _is_open_flag(i[14]) if len(i) > 14 else True
                cat, is_otc = classify_asset(symbol, name)
                items.append(
                    {
                        "symbol": symbol,
                        "name": name or symbol,
                        "category": cat,
                        "isOtc": is_otc,
                        "payoutPct": round(payout, 1),
                        "isOpen": bool(is_open),
                        "livePayoutKnown": payout > 0,
                        "updatedAt": time.time(),
                    }
                )
            except Exception:
                continue
        return items

    async def refresh_instruments(self, force: bool = False) -> List[Dict[str, Any]]:
        if not force and self.instruments and (time.time() - self.instruments_at) < 8.0:
            items = self._build_asset_items(self.instruments)
            for it in items:
                self.payouts[it["symbol"]] = it
            return items
        if not self.connected:
            return list(self.payouts.values())
        try:
            data = await self.call(lambda c: c.get_instruments(timeout=12), timeout=16.0)
            if isinstance(data, list) and len(data) > 0:
                self.instruments = data
                self.instruments_at = time.time()
                items = self._build_asset_items(data)
                self.payouts = {it["symbol"]: it for it in items}
                return items
        except Exception as exc:
            self.add_log("WARN", f"Asset list refresh failed: {exc}")
        return list(self.payouts.values())

    def snapshot(self) -> Dict[str, Any]:
        uptime = int(time.time() - self.connected_at) if self.connected_at and self.connected else 0
        return {
            "bridgeOnline": True,
            "connected": bool(self.connected),
            "connecting": self.connecting,
            "accountMode": self.account_mode,
            "balance": self.balance,
            "currency": self.currency,
            "uptimeSec": uptime,
            "lastError": self.last_error or (_IMPORT_ERROR or None),
            "reconnectAttempts": self._reconnect_attempts,
            "orders": self.orders[:100],
            "logs": self.logs[:40],
        }


STATE = BridgeState()


# ----------------------------------------------------------------- settlement
def _status_from_result(result: Any, profit: float) -> str:
    if profit > 0:
        return "WON"
    if profit < 0:
        return "LOST"
    r = str(result or "").lower()
    if r == "win":
        return "WON"
    if r == "loss":
        return "LOST"
    if r in ("draw", "tie"):
        return "DRAW"
    return "UNKNOWN"


async def settle_order(order: Dict[str, Any]) -> None:
    order_id = order["orderId"]
    duration = int(order.get("durationSec") or 60)
    # Give the broker a moment after expiry before asking for the result.
    await asyncio.sleep(max(1, duration) + 2)

    for attempt in range(6):
        if not STATE.connected:
            ok = await STATE.reconnect()
            if not ok:
                await asyncio.sleep(3)
                continue
        try:
            result, profit = await asyncio.wait_for(
                STATE.client.check_win(order_id, duration), timeout=min(60, duration + 30)
            )
            profit_f = _num(profit, 0.0)
            status = _status_from_result(result, profit_f)
            if status == "UNKNOWN":
                # Fall back to the trader history list.
                try:
                    hist = await asyncio.wait_for(STATE.client.get_history(), timeout=12.0)
                    for item in hist or []:
                        if str(item.get("ticket")) == str(order_id):
                            p = _num(item.get("profitAmount", item.get("profit", 0.0)), 0.0)
                            status = _status_from_result(item.get("win", ""), p)
                            profit_f = p
                            break
                except Exception:
                    pass
            if status != "UNKNOWN":
                order["status"] = status
                order["profit"] = round(profit_f, 2)
                order["closedAt"] = datetime.now(timezone.utc).isoformat()
                STATE.add_log(
                    "SUCCESS" if status == "WON" else "INFO",
                    f"Settled {order['asset']} {order['direction']} -> {status} ({profit_f:+.2f})",
                )
                break
        except Exception as exc:
            STATE.add_log("WARN", f"Settlement attempt {attempt + 1} for {order_id} failed: {exc}")
        await asyncio.sleep(3)

    if order.get("status") == "ACTIVE":
        order["status"] = "SETTLE_UNKNOWN"
        order["closedAt"] = datetime.now(timezone.utc).isoformat()
        STATE.add_log("WARN", f"Could not read settlement for {order_id} (check Trade History)")

    # Refresh balance after settlement.
    try:
        if STATE.connected and STATE.client is not None:
            STATE.balance = float(await asyncio.wait_for(STATE.client.get_balance(), timeout=6.0))
    except Exception:
        pass


# -------------------------------------------------------------------- handlers
def _is_weekend() -> bool:
    now = datetime.now(timezone.utc)
    wd = now.weekday()
    return wd == 5 or (wd == 4 and now.hour >= 21) or (wd == 6 and now.hour < 21)


async def handle_health(_request: web.Request) -> web.Response:
    if STATE.connected and STATE.client is not None:
        try:
            STATE.balance = float(await asyncio.wait_for(STATE.client.get_balance(), timeout=4.0))
        except Exception:
            pass
    return web.json_response(STATE.snapshot())


async def handle_connect(request: web.Request) -> web.Response:
    try:
        body = await request.json()
    except Exception:
        return web.json_response({"error": "Invalid JSON body"}, status=400)
    ssid = str(body.get("ssid", "")).strip()
    mode = str(body.get("accountMode", "DEMO")).upper()
    try:
        snap = await STATE.connect(ssid=ssid, account_mode=mode)
        return web.json_response(snap)
    except Exception as exc:
        return web.json_response({"error": str(exc), **STATE.snapshot()}, status=400)


async def handle_disconnect(_request: web.Request) -> web.Response:
    await STATE.disconnect()
    return web.json_response(STATE.snapshot())


async def handle_switch_mode(request: web.Request) -> web.Response:
    try:
        body = await request.json()
    except Exception:
        return web.json_response({"error": "Invalid JSON body"}, status=400)
    mode = str(body.get("accountMode", "DEMO")).upper()
    if mode not in ("DEMO", "REAL"):
        return web.json_response({"error": "accountMode must be DEMO or REAL"}, status=400)
    ssid = str(body.get("ssid") or STATE.raw_ssid or "").strip()
    if not ssid:
        STATE.account_mode = mode
        return web.json_response(STATE.snapshot())
    try:
        snap = await STATE.connect(ssid=ssid, account_mode=mode)
        return web.json_response(snap)
    except Exception as exc:
        return web.json_response({"error": str(exc), **STATE.snapshot()}, status=400)


async def handle_assets(_request: web.Request) -> web.Response:
    items = await STATE.refresh_instruments()
    if items and STATE.connected:
        items = [it for it in items]
    weekend = _is_weekend()
    for it in items:
        if it.get("category") == "FOREX" and not it.get("isOtc") and weekend:
            it["isOpen"] = False
    return web.json_response({"connected": bool(STATE.connected), "isWeekend": weekend, "assets": items})


async def handle_payouts(_request: web.Request) -> web.Response:
    assets_res = await handle_assets(_request)
    import json

    payload = json.loads(assets_res.text)
    return web.json_response(
        {
            "connected": payload.get("connected", False),
            "isWeekend": payload.get("isWeekend", False),
            "payouts": payload.get("assets", []),
        }
    )


async def handle_candles(request: web.Request) -> web.Response:
    asset = request.query.get("asset", "EURUSD").strip()
    if not re.match(r"^[#A-Za-z0-9_/-]{3,24}$", asset):
        return web.json_response({"error": "Invalid asset"}, status=400)
    try:
        period = int(request.query.get("timeframe", "60"))
        count = min(2000, max(10, int(request.query.get("count", "100"))))
    except ValueError:
        return web.json_response({"error": "Invalid timeframe/count"}, status=400)
    if period not in (5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 86400):
        period = 60

    cache_key = (asset, period, count)
    cached = STATE.candle_cache.get(cache_key)
    if cached and (time.time() - cached[0]) < 2.0:
        return web.json_response({"asset": asset, "candles": cached[1], "cached": True})

    if not STATE.connected:
        return web.json_response({"error": "Not connected to Quotex", "candles": []}, status=503)
    try:
        raw = await STATE.call(
            lambda c: c.get_candles(asset, None, count, period),
            timeout=25.0,
        )
        candles = [x for x in (normalize_candle(c) for c in (raw or [])) if x]
        candles.sort(key=lambda c: c["time"])
        if candles:
            STATE.candle_cache[cache_key] = (time.time(), candles)
        return web.json_response({"asset": asset, "candles": candles})
    except Exception as exc:
        return web.json_response({"error": str(exc), "candles": []}, status=502)


async def handle_history(request: web.Request) -> web.Response:
    asset = request.query.get("asset", "EURUSD").strip()
    if not re.match(r"^[#A-Za-z0-9_/-]{3,24}$", asset):
        return web.json_response({"error": "Invalid asset"}, status=400)
    try:
        lookback_days = min(30, max(1, int(request.query.get("lookbackDays", "5"))))
        period = int(request.query.get("period", "60"))
    except ValueError:
        return web.json_response({"error": "Invalid lookbackDays/period"}, status=400)

    if not STATE.connected:
        return web.json_response({"error": "Not connected to Quotex", "candles": []}, status=503)
    cache_key = (asset, period, -lookback_days)
    cached = STATE.candle_cache.get(cache_key)
    if cached and (time.time() - cached[0]) < 60.0:
        return web.json_response({"asset": asset, "count": len(cached[1]), "candles": cached[1], "cached": True})
    try:
        raw = await STATE.call(
            lambda c: c.get_historical_candles(asset, lookback_days * 86400, period),
            timeout=90.0,
        )
        candles = [x for x in (normalize_candle(c) for c in (raw or [])) if x]
        candles.sort(key=lambda c: c["time"])
        if candles:
            STATE.candle_cache[cache_key] = (time.time(), candles)
        return web.json_response(
            {"asset": asset, "lookbackDays": lookback_days, "count": len(candles), "candles": candles}
        )
    except Exception as exc:
        return web.json_response({"error": str(exc), "candles": []}, status=502)


async def handle_trade(request: web.Request) -> web.Response:
    if not STATE.connected:
        ok = await STATE.reconnect() if STATE.raw_ssid else False
        if not ok:
            return web.json_response({"error": "Connect your Quotex SSID first"}, status=400)

    try:
        body = await request.json()
    except Exception:
        return web.json_response({"error": "Invalid JSON body"}, status=400)

    asset = str(body.get("asset", "")).strip()
    direction_raw = str(body.get("direction", "")).upper()
    try:
        amount = float(body.get("amount", 1.0))
        duration = int(round(float(body.get("durationSec", 60))))
    except (TypeError, ValueError):
        return web.json_response({"error": "Invalid numeric amount or durationSec"}, status=400)

    if not re.match(r"^[#A-Za-z0-9_/-]{3,24}$", asset):
        return web.json_response({"error": "Invalid asset symbol"}, status=400)
    if direction_raw not in ("CALL", "PUT"):
        return web.json_response({"error": "direction must be CALL or PUT"}, status=400)
    if amount < 1.0 or amount > 20000.0:
        return web.json_response({"error": "amount must be between $1 and $20,000"}, status=400)
    if duration < 5 or duration > 14400:
        return web.json_response({"error": "durationSec must be between 5s and 14400s"}, status=400)

    direction = direction_raw.lower()
    try:
        def _do_buy(client: Any) -> Awaitable[Any]:
            return client.buy(amount, asset, direction, duration)

        ok, data = await STATE.call(_do_buy, timeout=max(20.0, min(45.0, duration + 20.0)))
        if ok is False:
            err = data.get("error") if isinstance(data, dict) else data
            raise RuntimeError(str(err or "Quotex rejected the order"))

        order_id = None
        if isinstance(data, dict):
            for key in ("id", "ticket", "orderId", "order_id"):
                if data.get(key):
                    order_id = str(data.get(key))
                    break
        elif isinstance(data, (str, int)):
            order_id = str(data)
        if not order_id:
            try:
                order_id = str(client_buy_id(STATE.client))
            except Exception:
                order_id = None
        if not order_id or order_id == "None":
            order_id = f"qx_{uuid.uuid4().hex[:12]}"

        payout = STATE.payouts.get(asset, {}).get("payoutPct", 0.0)
        record = {
            "orderId": order_id,
            "asset": asset,
            "direction": direction_raw,
            "amount": amount,
            "durationSec": duration,
            "accountMode": STATE.account_mode,
            "payoutPct": payout,
            "status": "ACTIVE",
            "profit": 0.0,
            "openedAt": datetime.now(timezone.utc).isoformat(),
            "expiresAt": datetime.fromtimestamp(time.time() + duration, tz=timezone.utc).isoformat(),
        }
        STATE.orders.insert(0, record)
        if len(STATE.orders) > 300:
            STATE.orders = STATE.orders[:300]

        STATE.add_log("INFO", f"Placed {STATE.account_mode} {direction_raw} ${amount:.2f} on {asset} ({duration}s)")
        asyncio.create_task(settle_order(record))

        try:
            if STATE.client is not None:
                STATE.balance = float(await asyncio.wait_for(STATE.client.get_balance(), timeout=4.0))
        except Exception:
            pass

        return web.json_response(
            {
                "ok": True,
                "orderId": order_id,
                "expiresAt": record["expiresAt"],
                "order": record,
                "balance": STATE.balance,
            }
        )
    except Exception as exc:
        STATE.add_log("ERROR", f"Order failed ({asset} {direction_raw}): {exc}")
        return web.json_response({"error": str(exc)}, status=502)


def client_buy_id(client: Any) -> Any:
    api = getattr(client, "api", None)
    return getattr(api, "buy_id", None) if api is not None else None


async def handle_orders(_request: web.Request) -> web.Response:
    return web.json_response({"orders": STATE.orders[:150]})


def create_app() -> web.Application:
    app = web.Application()
    app.router.add_get("/health", handle_health)
    app.router.add_post("/connect", handle_connect)
    app.router.add_post("/disconnect", handle_disconnect)
    app.router.add_post("/switch-mode", handle_switch_mode)
    app.router.add_get("/assets", handle_assets)
    app.router.add_get("/payouts", handle_payouts)
    app.router.add_get("/candles", handle_candles)
    app.router.add_get("/history", handle_history)
    app.router.add_post("/trade", handle_trade)
    app.router.add_get("/orders", handle_orders)
    return app


async def _startup(app: web.Application) -> None:
    STATE.start_monitor()


if __name__ == "__main__":
    app = create_app()
    app.on_startup.append(_startup)
    print(f"Starting Quotex Bridge on http://{HOST}:{PORT}", flush=True)
    web.run_app(app, host=HOST, port=PORT, print=None)
