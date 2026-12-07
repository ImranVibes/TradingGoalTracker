#!/bin/bash
# uvicorn is started first and left running as a child of PID 1; /init must be PID 1 so the
# image's own s6 services run (they create the Wine prefix and the MT5 install in /config).
# Running /init in the background makes s6 refuse to boot, which leaves /config/.wine missing
# and every broker install failing with "terminal64.exe not installed".

echo "[mt5-bridge] Starting FastAPI MT5 BridgeEA server on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

exec /init