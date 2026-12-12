"""
Local Pocket Option Execution & Data Bridge
Runs on 127.0.0.1:8765 using aiohttp + pocketoptionapi_async.
Supports DEMO, REAL, and TOURNAMENT account modes.
"""

import asyncio
import importlib
import json
import os
import re
import signal
import sys
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from aiohttp import web
from loguru import logger

import pocketoptionapi_async as _poa

# pocketoptionapi-async 2.0.1 (latest) has a packaging bug: connection_keep_alive.py uses
# absolute imports ("from models import ...", "from constants import ...") that only resolve
# when the package directory itself is on sys.path. Without this shim every connect() dies
# with "No module named 'models'". Register the package's own modules under their bare names.
for _name in (
    "models",
    "constants",
    "exceptions",
    "config",
    "utils",
    "monitoring",
    "websocket_client",
    "connection_monitor",
    "connection_keep_alive",
):
    if _name not in sys.modules:
        try:
            sys.modules[_name] = importlib.import_module(f"pocketoptionapi_async.{_name}")
        except Exception:  # noqa: BLE001 - only the modules that exist will register
            pass

# Second packaging bug: websocket_client.py calls websockets.connect(..., extra_headers=...),
# but websockets >= 14 removed that kwarg (renamed to additional_headers). Every regular
# connect() therefore throws TypeError instantly and the client falls back to the keep-alive
# manager, whose socket never feeds events back to the client handlers (deaf connection:
# no balance, no candles, no order acks). Translate the kwarg so the regular path works.
import websockets as _websockets
import inspect as _inspect

_orig_ws_connect = _websockets.connect

if "extra_headers" not in _inspect.signature(_orig_ws_connect).parameters:
    # websockets >= 14 removed extra_headers; translate so the legacy-style call works.
    def _compat_ws_connect(url, **kwargs):  # type: (object, **object) -> object
        headers = kwargs.pop("extra_headers", None)
        if headers is not None:
            kwargs.setdefault("additional_headers", headers)
        return _orig_ws_connect(url, **kwargs)

    _websockets.connect = _compat_ws_connect

from pocketoptionapi_async import AsyncPocketOptionClient
from pocketoptionapi_async.constants import ASSETS
from pocketoptionapi_async.models import Order, OrderDirection


HOST = os.environ.get("PO_BRIDGE_HOST", "127.0.0.1")
PORT = int(os.environ.get("PO_BRIDGE_PORT", "8765"))


def parse_auth_json(raw_ssid: str) -> Dict[str, Any]:
    """Extract JSON dict from a 42["auth",{...}] string if present."""
    s = (raw_ssid or "").strip()
    if s.startswith('42["auth",'):
        try:
            inner = s[len('42["auth",') : -1]
            parsed = json.loads(inner)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
    return {}


def normalize_ssid(raw_ssid: str) -> str:
    """Map Pocket Option's newer auth payloads onto the format the library expects.

    Current PO sends {"sessionToken": ...} (e.g. from cabinet/demo-quick-high-low), while
    pocketoptionapi_async only reads {"session": ...}. Rewriting the key keeps the rest of the
    auth payload (uid, lang, currentUrl, platform) intact for tournament auth.
    """
    s = (raw_ssid or "").strip()
    if not s.startswith('42["auth",'):
        return s
    auth = parse_auth_json(s)
    if "session" not in auth and auth.get("sessionToken"):
        auth["session"] = str(auth["sessionToken"])
        auth.pop("sessionToken", None)
        return f'42["auth",{json.dumps(auth, separators=(",", ":"))}]'
    return s



class TournamentAwarePocketOptionClient(AsyncPocketOptionClient):
    """Extends AsyncPocketOptionClient to preserve tournament auth fields and send tournament orders."""

    def __init__(
        self,
        ssid: str,
        account_mode: str = "DEMO",
        tournament_id: Optional[str] = None,
        **kwargs: Any,
    ):
        self.account_mode = account_mode.upper()
        self._auth_extras = parse_auth_json(ssid)
        if not tournament_id and isinstance(self._auth_extras.get("currentUrl"), str):
            m = re.search(r"tournament/[^/]+/(\d+)", self._auth_extras["currentUrl"])
            if m:
                tournament_id = m.group(1)
        self.tournament_id = tournament_id
        is_demo = self.account_mode == "DEMO"
        super().__init__(ssid=ssid, is_demo=is_demo, **kwargs)

    def _validate_and_parse_ssid(self, ssid: str) -> None:
        super()._validate_and_parse_ssid(normalize_ssid(ssid))
        # Re-build _formatted_ssid preserving tournament flags when in TOURNAMENT mode
        if self.account_mode == "TOURNAMENT" and self._auth_extras:
            payload = dict(self._auth_extras)
            if "session" not in payload and payload.get("sessionToken"):
                payload["session"] = str(payload.pop("sessionToken"))
            payload["isDemo"] = 0
            if "isTournament" not in payload:
                payload["isTournament"] = 1
            if self.tournament_id:
                payload["tournamentId"] = self.tournament_id
            self._formatted_ssid = f'42["auth",{json.dumps(payload, separators=(",", ":"))}]'
        if self._auth_extras.get("uid") is not None:
            try:
                self.uid = int(self._auth_extras["uid"])
            except (TypeError, ValueError):
                pass

    async def _send_order(self, order: Order) -> None:
        asset_name = order.asset
        payload: Dict[str, Any] = {
            "asset": asset_name,
            "amount": order.amount,
            "action": order.direction.value,
            "isDemo": 1 if self.account_mode == "DEMO" else 0,
            "requestId": order.request_id,
            "optionType": 100,
            "time": order.duration,
        }
        if self.account_mode == "TOURNAMENT":
            payload["isTournament"] = 1
            if self.tournament_id:
                payload["tournamentId"] = self.tournament_id

        message = f'42["openOrder",{json.dumps(payload, separators=(",", ":"))}]'
        if self._is_persistent and self._keep_alive_manager:
            await self._keep_alive_manager.send_message(message)
        else:
            await self._websocket.send_message(message)

        if self.enable_logging:
            logger.debug(f"Sent Pocket Option order ({self.account_mode}): {message}")


class BridgeState:
    def __init__(self) -> None:
        self.client: Optional[TournamentAwarePocketOptionClient] = None
        self.connected: bool = False
        self.connecting: bool = False
        self.account_mode: str = "DEMO"  # DEMO | REAL | TOURNAMENT
        self.tournament_id: Optional[str] = None
        self.raw_ssid: str = ""
        self.last_error: Optional[str] = None
        self.connected_at: Optional[float] = None
        self.balance: float = 0.0
        self.currency: str = "USD"
        self.uid: int = 0
        self.orders: List[Dict[str, Any]] = []
        self.logs: List[Dict[str, Any]] = []
        self.payouts: Dict[str, Dict[str, Any]] = {}
        self._lock = asyncio.Lock()

    def _on_payout_update(self, info: Dict[str, Any]) -> None:
        try:
            sym = str(info.get("symbol") or "").strip()
            if not sym:
                return
            payout = float(info.get("payout") or 0)
            asset_type = str(info.get("type") or "").lower()
            is_otc = "_otc" in sym.lower()
            if sym.startswith("#"):
                cat = "STOCK"
            elif is_otc:
                cat = "OTC"
            elif asset_type in ("cryptocurrency", "crypto") or any(k in sym for k in ("BTC", "ETH", "DASH", "BCH", "DOT", "LNK")):
                cat = "CRYPTO"
            elif asset_type in ("commodity", "commodities") or any(k in sym for k in ("XAU", "XAG", "Brent", "Crude", "XNG", "XPT", "XPD")):
                cat = "COMMODITY"
            elif asset_type in ("currency", "forex"):
                cat = "FOREX"
            else:
                cat = asset_type.upper() or "FOREX"
            self.payouts[sym] = {
                "symbol": sym,
                "name": str(info.get("name") or sym),
                "type": asset_type,
                "category": cat,
                "isOtc": is_otc,
                "payoutPct": payout,
                "isOpen": payout > 0,
                "updatedAt": time.time(),
            }
        except Exception:
            pass

    def add_log(self, level: str, message: str) -> None:
        entry = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": level,
            "message": message,
        }
        self.logs.insert(0, entry)
        if len(self.logs) > 80:
            self.logs = self.logs[:80]

    async def disconnect(self, silent: bool = False) -> None:
        was_active = self.client is not None or self.connected
        if self.client is not None:
            try:
                await self.client.disconnect()
            except Exception as exc:
                logger.warning(f"Disconnect error: {exc}")
        self.client = None
        self.connected = False
        self.connected_at = None
        if was_active and not silent:
            self.add_log("INFO", "Disconnected from Pocket Option")

    async def connect(
        self,
        ssid: str,
        account_mode: str = "DEMO",
        tournament_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        async with self._lock:
            clean_ssid = (ssid or "").strip()
            if not clean_ssid:
                raise ValueError("SSID is required")

            mode = account_mode.upper()
            if mode not in ("DEMO", "REAL", "TOURNAMENT"):
                raise ValueError("accountMode must be DEMO, REAL, or TOURNAMENT")

            prev_client = self.client
            prev_connected = self.connected
            prev_mode = self.account_mode
            prev_tournament_id = self.tournament_id
            prev_raw_ssid = self.raw_ssid

            self.connecting = True
            self.last_error = None

            region_errors: List[str] = []
            sink_id = logger.add(
                lambda msg: region_errors.append(msg.record["message"]) if msg.record["level"].name in ("WARNING", "ERROR") else None,
                level="WARNING",
            )
            try:
                client = TournamentAwarePocketOptionClient(
                    ssid=clean_ssid,
                    account_mode=mode,
                    tournament_id=tournament_id,
                    persistent_connection=False,
                    auto_reconnect=True,
                    enable_logging=True,
                )
                try:
                    client.add_event_callback("payout_update", self._on_payout_update)
                except Exception:
                    pass
                ok = await asyncio.wait_for(client.connect(), timeout=16.0)
                if not ok:
                    detail = region_errors[-1] if region_errors else "All Pocket Option regions rejected the connection"
                    raise RuntimeError(f"Pocket Option WebSocket failed: {detail}")

                # Only disconnect the old session AFTER the new session succeeds!
                if prev_client is not None:
                    try:
                        await prev_client.disconnect()
                    except Exception:
                        pass

                self.client = client
                self.connected = True
                self.connecting = False
                self.account_mode = mode
                self.tournament_id = tournament_id
                self.raw_ssid = clean_ssid
                self.connected_at = time.time()
                self.uid = getattr(client, "uid", 0) or 0

                try:
                    bal = await asyncio.wait_for(client.get_balance(), timeout=4.0)
                    if bal is not None:
                        self.balance = float(getattr(bal, "balance", 0.0) or 0.0)
                        self.currency = str(getattr(bal, "currency", "USD") or "USD")
                except Exception as bal_exc:
                    self.add_log("WARN", f"Connected, balance fetch pending: {bal_exc}")

                self.add_log(
                    "SUCCESS",
                    f"Connected to Pocket Option ({mode}) · Balance ${self.balance:.2f} {self.currency}",
                )
                return self.snapshot()
            except Exception as exc:
                err_msg = str(exc) or type(exc).__name__
                self.last_error = err_msg
                # Restore previous working session if one existed
                self.client = prev_client
                self.connected = prev_connected
                self.account_mode = prev_mode
                self.tournament_id = prev_tournament_id
                self.raw_ssid = prev_raw_ssid
                self.add_log("ERROR", f"Connection failed ({mode}): {err_msg}")
                raise RuntimeError(err_msg) from exc
            finally:
                try:
                    logger.remove(sink_id)
                except Exception:
                    pass
                self.connecting = False

    def snapshot(self) -> Dict[str, Any]:
        uptime = int(time.time() - self.connected_at) if self.connected_at and self.connected else 0
        is_socket_up = bool(self.client and getattr(self.client, "is_connected", False))
        return {
            "bridgeOnline": True,
            "connected": self.connected and is_socket_up,
            "connecting": self.connecting,
            "accountMode": self.account_mode,
            "tournamentId": self.tournament_id,
            "uid": self.uid,
            "balance": self.balance,
            "currency": self.currency,
            "uptimeSec": uptime,
            "lastError": self.last_error,
            "orders": self.orders[:50],
            "logs": self.logs[:30],
        }


STATE = BridgeState()


async def watch_order_settlement(order_record: Dict[str, Any], duration_sec: int) -> None:
    """Wait for order expiry and poll Pocket Option for settlement result."""
    order_id = order_record["orderId"]
    try:
        await asyncio.sleep(max(1, duration_sec) + 2)
        if not STATE.client or not STATE.connected:
            order_record["status"] = "EXPIRED_OFFLINE"
            return

        result = await asyncio.wait_for(STATE.client.check_win(order_id), timeout=25.0)
        if result:
            profit = float(result.get("profit", 0.0) or 0.0)
            res_type = str(result.get("result", "")).upper()
            if res_type == "WIN" or profit > 0:
                order_record["status"] = "WON"
            elif res_type == "DRAW" or profit == 0:
                order_record["status"] = "DRAW"
            else:
                order_record["status"] = "LOST"
            order_record["profit"] = profit
            order_record["closedAt"] = datetime.now(timezone.utc).isoformat()
            STATE.add_log(
                "SUCCESS" if order_record["status"] == "WON" else "INFO",
                f"Settled {order_record['asset']} {order_record['direction']} -> {order_record['status']} ({profit:+.2f})",
            )

        # Refresh balance
        try:
            bal = await asyncio.wait_for(STATE.client.get_balance(), timeout=5.0)
            if bal is not None:
                STATE.balance = float(getattr(bal, "balance", STATE.balance) or STATE.balance)
        except Exception:
            pass
    except Exception as exc:
        logger.warning(f"Settlement watch failed for {order_id}: {exc}")
        order_record["status"] = "SETTLE_UNKNOWN"


async def handle_health(_request: web.Request) -> web.Response:
    if STATE.client and STATE.connected:
        try:
            bal = await asyncio.wait_for(STATE.client.get_balance(), timeout=3.0)
            if bal is not None:
                STATE.balance = float(getattr(bal, "balance", STATE.balance) or STATE.balance)
        except Exception:
            pass
    return web.json_response(STATE.snapshot())


async def handle_connect(request: web.Request) -> web.Response:
    try:
        body = await request.json()
    except Exception:
        return web.json_response({"error": "Invalid JSON body"}, status=400)

    ssid = str(body.get("ssid", "")).strip()
    account_mode = str(body.get("accountMode", "DEMO")).upper()
    tournament_id = body.get("tournamentId")
    if tournament_id is not None:
        tournament_id = str(tournament_id).strip() or None

    try:
        snap = await STATE.connect(ssid=ssid, account_mode=account_mode, tournament_id=tournament_id)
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
    tournament_id = body.get("tournamentId")
    ssid = str(body.get("ssid") or STATE.raw_ssid or "").strip()

    if not ssid:
        STATE.account_mode = mode
        return web.json_response(STATE.snapshot())

    try:
        snap = await STATE.connect(ssid=ssid, account_mode=mode, tournament_id=tournament_id)
        return web.json_response(snap)
    except Exception as exc:
        return web.json_response({"error": str(exc), **STATE.snapshot()}, status=400)


async def handle_assets(_request: web.Request) -> web.Response:
    items = []
    for sym, aid in ASSETS.items():
        if sym.startswith("#"):
            cat = "STOCK"
        elif "_otc" in sym:
            cat = "OTC"
        elif any(k in sym for k in ("BTC", "ETH", "DASH", "BCH", "DOT", "LNK")):
            cat = "CRYPTO"
        elif any(k in sym for k in ("XAU", "XAG", "Brent", "Crude", "XNG", "XPT", "XPD")):
            cat = "COMMODITY"
        elif any(k in sym for k in ("SP500", "NAS", "DJI", "JPN", "EUR", "GBP", "AUS", "CAC", "AEX", "SMI", "H33")) and len(sym) <= 6 and not sym.endswith("USD") and not sym.endswith("JPY"):
            cat = "INDEX"
        else:
            cat = "FOREX"
        items.append({"symbol": sym, "id": aid, "category": cat, "isOtc": "_otc" in sym})
    return web.json_response({"assets": items})


async def handle_candles(request: web.Request) -> web.Response:
    if not STATE.client or not STATE.connected:
        return web.json_response({"error": "Not connected to Pocket Option", "candles": []}, status=400)

    asset = request.query.get("asset", "EURUSD")
    tf_raw = request.query.get("timeframe", "60")
    count = min(300, max(10, int(request.query.get("count", "100"))))
    try:
        timeframe: Any = int(tf_raw)
    except ValueError:
        timeframe = tf_raw

    try:
        candles = await asyncio.wait_for(STATE.client.get_candles(asset, timeframe, count), timeout=12.0)
        formatted = [
            {
                "time": int(c.timestamp.timestamp()) if hasattr(c.timestamp, "timestamp") else int(c.timestamp),
                "open": float(c.open),
                "high": float(c.high),
                "low": float(c.low),
                "close": float(c.close),
                "volume": float(getattr(c, "volume", 0) or 0),
            }
            for c in (candles or [])
        ]
        return web.json_response({"asset": asset, "candles": formatted})
    except Exception as exc:
        return web.json_response({"error": str(exc), "candles": []}, status=500)


async def handle_trade(request: web.Request) -> web.Response:
    if not STATE.client or not STATE.connected:
        return web.json_response({"error": "Connect your Pocket Option SSID first"}, status=400)

    try:
        body = await request.json()
    except Exception:
        return web.json_response({"error": "Invalid JSON body"}, status=400)

    asset = str(body.get("asset", "")).strip()
    direction_raw = str(body.get("direction", "")).upper()
    try:
        amount = float(body.get("amount", 1.0))
        duration = int(body.get("durationSec", 60))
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

    direction = OrderDirection.CALL if direction_raw == "CALL" else OrderDirection.PUT

    try:
        res = await asyncio.wait_for(
            STATE.client.place_order(asset=asset, amount=amount, direction=direction, duration=duration),
            timeout=15.0,
        )
        order_id = str(getattr(res, "order_id", None) or uuid.uuid4())
        record = {
            "orderId": order_id,
            "asset": asset,
            "direction": direction_raw,
            "amount": amount,
            "durationSec": duration,
            "accountMode": STATE.account_mode,
            "status": "ACTIVE",
            "profit": 0.0,
            "openedAt": datetime.now(timezone.utc).isoformat(),
            "expiresAt": datetime.fromtimestamp(time.time() + duration, tz=timezone.utc).isoformat(),
        }
        STATE.orders.insert(0, record)
        if len(STATE.orders) > 200:
            STATE.orders = STATE.orders[:200]

        STATE.add_log("INFO", f"Placed {STATE.account_mode} {direction_raw} ${amount:.2f} on {asset} ({duration}s)")
        asyncio.create_task(watch_order_settlement(record, duration))

        # Refresh balance
        try:
            bal = await asyncio.wait_for(STATE.client.get_balance(), timeout=3.0)
            if bal is not None:
                STATE.balance = float(getattr(bal, "balance", STATE.balance) or STATE.balance)
        except Exception:
            pass

        return web.json_response({"ok": True, "order": record, "balance": STATE.balance})
    except Exception as exc:
        STATE.add_log("ERROR", f"Order failed ({asset} {direction_raw}): {exc}")
        return web.json_response({"error": str(exc)}, status=500)


async def handle_orders(_request: web.Request) -> web.Response:
    return web.json_response({"orders": STATE.orders[:100]})


async def handle_payouts(_request: web.Request) -> web.Response:
    now_utc = datetime.now(timezone.utc)
    # Forex market is closed Sat/Sun (and Friday >= 21:00 UTC until Sunday < 21:00 UTC)
    wd = now_utc.weekday()  # Mon=0 .. Sun=6
    is_weekend = wd == 5 or (wd == 4 and now_utc.hour >= 21) or (wd == 6 and now_utc.hour < 21)
    items = list(STATE.payouts.values())
    if not items:
        for sym, aid in ASSETS.items():
            is_otc = "_otc" in sym.lower()
            if sym.startswith("#"):
                cat = "STOCK"
            elif is_otc:
                cat = "OTC"
            elif any(k in sym for k in ("BTC", "ETH", "DASH", "BCH", "DOT", "LNK")):
                cat = "CRYPTO"
            elif any(k in sym for k in ("XAU", "XAG", "Brent", "Crude", "XNG", "XPT", "XPD")):
                cat = "COMMODITY"
            elif any(k in sym for k in ("SP500", "NAS", "DJI", "JPN", "EUR", "GBP", "AUS", "CAC", "AEX", "SMI", "H33")) and len(sym) <= 6 and not sym.endswith("USD") and not sym.endswith("JPY"):
                cat = "INDEX"
            else:
                cat = "FOREX"
            items.append({
                "symbol": sym,
                "id": aid,
                "name": sym,
                "category": cat,
                "isOtc": is_otc,
                "payoutPct": 0.0,
                "isOpen": False if (cat == "FOREX" and not is_otc and is_weekend) else True,
                "livePayoutKnown": False,
            })
    else:
        for it in items:
            it["livePayoutKnown"] = True
            if it.get("category") == "FOREX" and not it.get("isOtc") and is_weekend:
                it["isOpen"] = False
    return web.json_response({
        "connected": bool(STATE.client and STATE.connected),
        "isWeekend": is_weekend,
        "payouts": items,
    })


async def handle_history(request: web.Request) -> web.Response:
    if not STATE.client or not STATE.connected:
        return web.json_response({"error": "Not connected to Pocket Option", "candles": []}, status=400)

    asset = request.query.get("asset", "EURUSD")
    lookback_days = min(365, max(1, int(request.query.get("lookbackDays", "30"))))
    max_pages = min(120, max(1, int(request.query.get("maxPages", "45"))))

    target_start = time.time() - (lookback_days * 86400)
    cursor_dt: Optional[datetime] = None
    seen: Dict[int, Dict[str, Any]] = {}

    for _ in range(max_pages):
        try:
            batch = await asyncio.wait_for(
                STATE.client.get_candles(asset, 60, 300, end_time=cursor_dt),
                timeout=12.0,
            )
        except Exception:
            break
        if not batch:
            break

        oldest_ts: Optional[int] = None
        added = 0
        for c in batch:
            ts = int(c.timestamp.timestamp()) if hasattr(c.timestamp, "timestamp") else int(c.timestamp)
            if oldest_ts is None or ts < oldest_ts:
                oldest_ts = ts
            if ts not in seen:
                seen[ts] = {
                    "time": ts,
                    "open": float(c.open),
                    "high": float(c.high),
                    "low": float(c.low),
                    "close": float(c.close),
                    "volume": float(getattr(c, "volume", 0) or 0),
                }
                added += 1

        if oldest_ts is None or oldest_ts <= target_start or added == 0:
            break
        cursor_dt = datetime.fromtimestamp(oldest_ts - 60, tz=timezone.utc)
        await asyncio.sleep(0.12)

    sorted_candles = [seen[k] for k in sorted(seen.keys()) if k >= target_start]
    return web.json_response({
        "asset": asset,
        "lookbackDays": lookback_days,
        "count": len(sorted_candles),
        "candles": sorted_candles,
    })


def create_app() -> web.Application:
    app = web.Application()
    app.router.add_get("/health", handle_health)
    app.router.add_post("/connect", handle_connect)
    app.router.add_post("/disconnect", handle_disconnect)
    app.router.add_post("/switch-mode", handle_switch_mode)
    app.router.add_get("/assets", handle_assets)
    app.router.add_get("/candles", handle_candles)
    app.router.add_post("/trade", handle_trade)
    app.router.add_get("/orders", handle_orders)
    app.router.add_get("/payouts", handle_payouts)
    app.router.add_get("/history", handle_history)
    return app


if __name__ == "__main__":
    logger.info(f"Starting Pocket Option Bridge on http://{HOST}:{PORT}")
    web.run_app(create_app(), host=HOST, port=PORT, print=None)
