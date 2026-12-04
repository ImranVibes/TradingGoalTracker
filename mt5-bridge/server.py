import os
import subprocess
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
import rpyc

app = FastAPI(title="MT5 Headless Bridge", version="2.1.0")

BRIDGE_TOKEN = os.environ.get("MT5_BRIDGE_TOKEN", "").strip()
MT5_HOST = os.environ.get("MT5_HOST", "127.0.0.1").strip()
MT5_PORT = int(os.environ.get("MT5_PORT", "8002"))

_rpyc_conn = None

STATE = {
    "login": None,
    "password": None,
    "server": None,
    "symbol": None,
}


def get_mt5(reconnect: bool = False):
    global _rpyc_conn
    if reconnect or _rpyc_conn is None or _rpyc_conn.closed:
        if _rpyc_conn is not None:
            try:
                _rpyc_conn.close()
            except Exception:
                pass
        _rpyc_conn = rpyc.classic.connect(MT5_HOST, MT5_PORT)
        _rpyc_conn._config["sync_request_timeout"] = 60
    return _rpyc_conn.modules.MetaTrader5, _rpyc_conn


def check_auth(authorization: Optional[str]):
    if not BRIDGE_TOKEN:
        return
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    token = authorization.replace("Bearer ", "", 1).strip()
    if token != BRIDGE_TOKEN:
        raise HTTPException(status_code=403, detail="Invalid bridge token")


def ensure_connected():
    mt5, conn = get_mt5()
    try:
        info = mt5.terminal_info()
        acc = mt5.account_info()
        if info is not None and acc is not None and info.connected:
            return mt5, conn
    except Exception:
        mt5, conn = get_mt5(reconnect=True)

    if STATE["login"] and STATE["password"] and STATE["server"]:
        mt5.initialize(path=r"C:\Program Files\MetaTrader 5\terminal64.exe", timeout=15000)
        ok = mt5.login(
            login=int(STATE["login"]),
            password=str(STATE["password"]),
            server=str(STATE["server"]),
            timeout=15000,
        )
        if ok:
            return mt5, conn
    raise HTTPException(status_code=503, detail="MT5 terminal not connected")


def resolve_gold_symbol(mt5, preferred: Optional[str] = None) -> str:
    if preferred:
        sym = mt5.symbol_info(preferred)
        if sym is not None:
            if not sym.visible:
                mt5.symbol_select(preferred, True)
            return preferred

    if STATE["symbol"]:
        sym = mt5.symbol_info(STATE["symbol"])
        if sym is not None:
            if not sym.visible:
                mt5.symbol_select(STATE["symbol"], True)
            return STATE["symbol"]

    candidates = ["XAUUSD", "XAUUSD.r", "XAUUSD.raw", "XAUUSDm", "XAUUSD+", "XAUUSDpro", "GOLD", "XAU/USD"]
    for c in candidates:
        sym = mt5.symbol_info(c)
        if sym is not None:
            mt5.symbol_select(c, True)
            STATE["symbol"] = c
            return c

    all_syms = mt5.symbols_get() or []
    for s in all_syms:
        name_u = str(s.name).upper()
        if "XAUUSD" in name_u or name_u == "GOLD":
            mt5.symbol_select(s.name, True)
            STATE["symbol"] = s.name
            return s.name

    raise HTTPException(status_code=404, detail="Gold symbol (XAUUSD) not found on this MT5 broker")


def pick_filling_mode(mt5, symbol_info) -> int:
    fm = int(getattr(symbol_info, "filling_mode", 0))
    if fm & 2:
        return mt5.ORDER_FILLING_IOC
    if fm & 1:
        return mt5.ORDER_FILLING_FOK
    return mt5.ORDER_FILLING_RETURN


class ConnectReq(BaseModel):
    login: int
    password: str
    server: str
    symbol: Optional[str] = None


class OrderReq(BaseModel):
    symbol: Optional[str] = None
    side: str
    lots: float
    sl: Optional[float] = None
    tp: Optional[float] = None
    comment: Optional[str] = "GoldPortal"
    magic: int = 88088


class AmendReq(BaseModel):
    ticket: int
    sl: Optional[float] = None
    tp: Optional[float] = None


class CloseReq(BaseModel):
    ticket: int
    pct: float = 100.0


@app.get("/health")
def health():
    return {
        "ok": True,
        "rpycConnected": _rpyc_conn is not None and not _rpyc_conn.closed,
        "initialized": _rpyc_conn is not None and STATE["login"] is not None,
        "connected": STATE["login"] is not None,
        "login": STATE["login"],
        "server": STATE["server"],
    }


@app.get("/debug")
def debug_info():
    ps_out = subprocess.getoutput("ps aux | grep -i -E 'terminal64|wine|python|rpyc' | head -n 25")
    xwin = subprocess.getoutput("DISPLAY=:1 xwininfo -root -tree 2>&1 | head -n 35")
    winpy_log = subprocess.getoutput("tail -n 25 /tmp/winpy64.log 2>&1")
    mt5_logs = subprocess.getoutput(
        "python3 -c \"import glob; files=sorted(glob.glob('/config/.wine/drive_c/Program Files/MetaTrader 5/Logs/*.log') + glob.glob('/config/.wine/drive_c/users/abc/AppData/Roaming/MetaQuotes/Terminal/*/Logs/*.log')); "
        "print('\\n---\\n'.join(f + ':\\n' + open(f,'rb').read().decode('utf-16-le', errors='ignore')[-2500:] for f in files[-3:]))\" 2>&1"
    )
    return {"ps": ps_out, "xwin": xwin, "winpy64_log": winpy_log, "mt5_logs": mt5_logs}


@app.get("/test-mt5")
def test_mt5():
    mt5, conn = get_mt5(reconnect=True)
    # 1. Close any blocking modal dialogs (e.g. Welcome to LiveUpdate / Open an Account) via Win32
    closed = conn.eval("""
(lambda: (
    __import__('ctypes').windll.user32.EnumWindows(
        __import__('ctypes').WINFUNCTYPE(__import__('ctypes').c_bool, __import__('ctypes').c_void_p, __import__('ctypes').c_void_p)(
            lambda h, l: (
                (lambda buf: (
                    __import__('ctypes').windll.user32.GetWindowTextW(h, buf, 256),
                    __import__('ctypes').windll.user32.PostMessageW(h, 0x0010, 0, 0) if ('LiveUpdate' in buf.value or buf.value == '') and __import__('ctypes').windll.user32.IsWindowVisible(h) else None,
                    True
                )[2])(__import__('ctypes').create_unicode_buffer(256))
            )
        ), 0
    )
))()
""")
    time.sleep(1.0)
    ok1 = mt5.initialize(path=r"C:\Program Files\MetaTrader 5\terminal64.exe", timeout=15000)
    err1 = str(mt5.last_error()) if not ok1 else None
    if ok1:
        return {"step": "existing", "ok": True, "info": str(mt5.terminal_info())}

    # 2. Kill terminal64.exe and let mt5.initialize() launch it directly
    subprocess.run(["pkill", "-9", "-u", "abc", "-f", "terminal64.exe"], check=False)
    time.sleep(2.0)
    ok2 = mt5.initialize(path=r"C:\Program Files\MetaTrader 5\terminal64.exe", timeout=35000)
    err2 = str(mt5.last_error()) if not ok2 else None
    info2 = str(mt5.terminal_info()) if ok2 else None
    return {"ok1": ok1, "err1": err1, "ok2": ok2, "err2": err2, "info2": info2}


@app.post("/connect")
def connect(req: ConnectReq, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    try:
        mt5, conn = get_mt5(reconnect=True)
        mt5_path = r"C:\Program Files\MetaTrader 5\terminal64.exe"

        # Fast path: try connecting to already-running terminal64.exe first
        ok = mt5.initialize(path=mt5_path, login=int(req.login), password=req.password, server=req.server, timeout=25000)

        if not ok:
            # Write headless MT5 auto-login config so terminal64.exe bypasses the first-run wizard
            ini_path = "/config/.wine/drive_c/mt5_autologin.ini"
            if os.path.isdir("/config/.wine/drive_c"):
                with open(ini_path, "w", encoding="utf-8") as f:
                    f.write(
                        f"[Common]\n"
                        f"Login={int(req.login)}\n"
                        f"Password={req.password}\n"
                        f"Server={req.server}\n"
                        f"KeepPrivate=1\n"
                        f"NewsEnable=0\n"
                        f"LiveUpdate=0\n"
                    )
                subprocess.run(["pkill", "-9", "-u", "abc", "-f", "terminal64.exe"], check=False)
                time.sleep(1.5)
                subprocess.Popen(
                    [
                        "su", "-s", "/bin/bash", "abc", "-c",
                        'WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" '
                        'wine "C:\\Program Files\\MetaTrader 5\\terminal64.exe" "/config:C:\\\\mt5_autologin.ini"'
                    ],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                time.sleep(20.0)

            ok = mt5.initialize(path=mt5_path, login=int(req.login), password=req.password, server=req.server, timeout=30000)
            if not ok:
                ok = mt5.initialize(timeout=30000)
        if not ok:
            err = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 initialize failed: {err}")
        logged_in = mt5.login(
            login=int(req.login),
            password=req.password,
            server=req.server,
            timeout=15000,
        )
        if not logged_in:
            err = mt5.last_error()
            raise HTTPException(status_code=400, detail=f"MT5 login failed: {err}")

        acc = mt5.account_info()
        if acc is None:
            raise HTTPException(status_code=400, detail="MT5 account_info returned None after login")

        STATE["login"] = int(req.login)
        STATE["password"] = req.password
        STATE["server"] = req.server
        STATE["symbol"] = req.symbol.strip() if req.symbol else None

        resolved_sym = resolve_gold_symbol(mt5, STATE["symbol"])
        return {
            "success": True,
            "login": int(acc.login),
            "server": str(acc.server),
            "company": str(acc.company),
            "currency": str(acc.currency),
            "balance": round(float(acc.balance), 2),
            "equity": round(float(acc.equity), 2),
            "leverage": int(acc.leverage),
            "tradeAllowed": bool(acc.trade_allowed),
            "symbol": resolved_sym,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"MT5 bridge error: {exc}")


@app.get("/snapshot")
def snapshot(symbol: Optional[str] = None, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    mt5, conn = ensure_connected()
    acc = mt5.account_info()
    if acc is None:
        raise HTTPException(status_code=503, detail="MT5 account info unavailable")

    sym_name = resolve_gold_symbol(mt5, symbol)
    tick = mt5.symbol_info_tick(sym_name)
    bid = round(float(tick.bid), 2) if tick else 0.0
    ask = round(float(tick.ask), 2) if tick else 0.0
    mid = round((bid + ask) / 2.0, 2) if bid > 0 and ask > 0 else 0.0
    spread = round(max(0.0, ask - bid), 2) if bid > 0 and ask > 0 else 0.2

    raw_positions = mt5.positions_get(symbol=sym_name) or []
    positions = []
    for p in raw_positions:
        side = "BUY" if p.type == mt5.POSITION_TYPE_BUY else "SELL"
        positions.append({
            "positionId": int(p.ticket),
            "symbol": str(p.symbol),
            "side": side,
            "lots": round(float(p.volume), 2),
            "entryPrice": round(float(p.price_open), 2),
            "currentPrice": round(float(p.price_current), 2),
            "stopLoss": round(float(p.sl), 2) if p.sl and p.sl > 0 else None,
            "takeProfit": round(float(p.tp), 2) if p.tp and p.tp > 0 else None,
            "unrealizedPnl": round(float(p.profit) + float(p.swap), 2),
            "swap": round(float(p.swap), 2),
            "openTime": int(p.time_msc) if getattr(p, "time_msc", 0) else int(p.time) * 1000,
            "strategy": str(p.comment or "MT5"),
        })

    return {
        "balance": round(float(acc.balance), 2),
        "equity": round(float(acc.equity), 2),
        "unrealizedPnl": round(float(acc.profit), 2),
        "marginUsed": round(float(acc.margin), 2),
        "freeMargin": round(float(acc.margin_free), 2),
        "marginLevel": round(float(acc.margin_level), 2) if acc.margin_level else 0.0,
        "leverage": int(acc.leverage),
        "currency": str(acc.currency),
        "server": str(acc.server),
        "login": int(acc.login),
        "symbol": sym_name,
        "positions": positions,
        "spot": {"bid": bid, "ask": ask, "mid": mid, "spread": spread},
    }


@app.post("/order")
def place_order(req: OrderReq, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    mt5, conn = ensure_connected()

    sym_name = resolve_gold_symbol(mt5, req.symbol)
    sym_info = mt5.symbol_info(sym_name)
    tick = mt5.symbol_info_tick(sym_name)
    if sym_info is None or tick is None:
        raise HTTPException(status_code=400, detail=f"Symbol {sym_name} quote unavailable")

    side_u = req.side.upper()
    is_buy = side_u == "BUY"
    price = float(tick.ask if is_buy else tick.bid)
    digits = int(sym_info.digits)
    vol_step = float(sym_info.volume_step or 0.01)
    vol_min = float(sym_info.volume_min or 0.01)
    vol_max = float(sym_info.volume_max or 100.0)
    lots = max(vol_min, min(vol_max, round(round(req.lots / vol_step) * vol_step, 2)))

    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": sym_name,
        "volume": lots,
        "type": mt5.ORDER_TYPE_BUY if is_buy else mt5.ORDER_TYPE_SELL,
        "price": round(price, digits),
        "deviation": 30,
        "magic": req.magic,
        "comment": (req.comment or "GoldPortal")[:31],
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": pick_filling_mode(mt5, sym_info),
    }
    if req.sl and req.sl > 0:
        request["sl"] = round(float(req.sl), digits)
    if req.tp and req.tp > 0:
        request["tp"] = round(float(req.tp), digits)

    res = mt5.order_send(conn.builtins.dict(request))
    if res is None or res.retcode != mt5.TRADE_RETCODE_DONE:
        code = res.retcode if res else -1
        msg = res.comment if res else str(mt5.last_error())
        raise HTTPException(status_code=400, detail=f"MT5 order rejected ({code}): {msg}")

    return {
        "success": True,
        "ticket": int(res.order),
        "deal": int(res.deal),
        "lots": lots,
        "price": round(float(res.price or price), digits),
        "symbol": sym_name,
    }


@app.post("/amend")
def amend_position(req: AmendReq, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    mt5, conn = ensure_connected()

    pos_list = mt5.positions_get(ticket=int(req.ticket))
    if not pos_list:
        raise HTTPException(status_code=404, detail=f"Position {req.ticket} not found")
    pos = pos_list[0]
    sym_info = mt5.symbol_info(pos.symbol)
    digits = int(sym_info.digits) if sym_info else 2

    new_sl = round(float(req.sl), digits) if req.sl and req.sl > 0 else float(pos.sl or 0.0)
    new_tp = round(float(req.tp), digits) if req.tp and req.tp > 0 else float(pos.tp or 0.0)

    res = mt5.order_send(conn.builtins.dict({
        "action": mt5.TRADE_ACTION_SLTP,
        "symbol": str(pos.symbol),
        "position": int(pos.ticket),
        "sl": new_sl,
        "tp": new_tp,
    }))
    if res is None or res.retcode != mt5.TRADE_RETCODE_DONE:
        code = res.retcode if res else -1
        msg = res.comment if res else str(mt5.last_error())
        raise HTTPException(status_code=400, detail=f"MT5 amend failed ({code}): {msg}")

    return {"success": True, "ticket": int(pos.ticket), "sl": new_sl, "tp": new_tp}


@app.post("/close")
def close_position(req: CloseReq, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    mt5, conn = ensure_connected()

    pos_list = mt5.positions_get(ticket=int(req.ticket))
    if not pos_list:
        raise HTTPException(status_code=404, detail=f"Position {req.ticket} not found")
    pos = pos_list[0]
    sym_info = mt5.symbol_info(pos.symbol)
    tick = mt5.symbol_info_tick(pos.symbol)
    if sym_info is None or tick is None:
        raise HTTPException(status_code=400, detail="Symbol quote unavailable")

    digits = int(sym_info.digits)
    vol_step = float(sym_info.volume_step or 0.01)
    vol_min = float(sym_info.volume_min or 0.01)
    close_vol = (
        float(pos.volume)
        if req.pct >= 99
        else max(vol_min, round(round((float(pos.volume) * req.pct / 100.0) / vol_step) * vol_step, 2))
    )
    close_vol = min(float(pos.volume), close_vol)

    is_buy_pos = pos.type == mt5.POSITION_TYPE_BUY
    close_type = mt5.ORDER_TYPE_SELL if is_buy_pos else mt5.ORDER_TYPE_BUY
    price = float(tick.bid if is_buy_pos else tick.ask)

    res = mt5.order_send(conn.builtins.dict({
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": str(pos.symbol),
        "volume": close_vol,
        "type": close_type,
        "position": int(pos.ticket),
        "price": round(price, digits),
        "deviation": 30,
        "magic": int(pos.magic),
        "comment": "GoldPortal Close",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": pick_filling_mode(mt5, sym_info),
    }))
    if res is None or res.retcode != mt5.TRADE_RETCODE_DONE:
        code = res.retcode if res else -1
        msg = res.comment if res else str(mt5.last_error())
        raise HTTPException(status_code=400, detail=f"MT5 close failed ({code}): {msg}")

    return {"success": True, "ticket": int(pos.ticket), "closedLots": close_vol}


@app.get("/history")
def history(days: int = 14, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    mt5, conn = ensure_connected()

    now = datetime.now(timezone.utc) + timedelta(hours=2)
    start = now - timedelta(days=max(1, min(90, days)))
    deals = mt5.history_deals_get(int(start.timestamp()), int(now.timestamp())) or []

    grouped = {}
    for d in deals:
        pos_id = int(getattr(d, "position_id", 0) or 0)
        if pos_id <= 0:
            continue
        g = grouped.setdefault(pos_id, {
            "positionId": pos_id,
            "symbol": str(d.symbol),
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
            "lastDealId": int(d.ticket),
        })
        ts_ms = int(d.time_msc) if getattr(d, "time_msc", 0) else int(d.time) * 1000
        g["commission"] += float(d.commission or 0.0)
        g["swap"] += float(d.swap or 0.0)
        g["profit"] += float(d.profit or 0.0)
        g["lastDealId"] = int(d.ticket)
        if d.comment and not g["comment"]:
            g["comment"] = str(d.comment)

        if d.entry == mt5.DEAL_ENTRY_IN:
            g["entrySide"] = "BUY" if d.type == mt5.DEAL_TYPE_BUY else "SELL"
            g["entryQty"] += float(d.volume)
            g["entryNotional"] += float(d.volume) * float(d.price)
            if g["entryTime"] is None or ts_ms < g["entryTime"]:
                g["entryTime"] = ts_ms
        elif d.entry in (mt5.DEAL_ENTRY_OUT, mt5.DEAL_ENTRY_OUT_BY, mt5.DEAL_ENTRY_INOUT):
            g["exitQty"] += float(d.volume)
            g["exitNotional"] += float(d.volume) * float(d.price)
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
