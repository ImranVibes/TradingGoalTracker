#!/bin/bash
# Keep the API in the foreground so the container is only healthy while uvicorn is actually up.
#
# Terminal lifecycle belongs to POST /connect: that path installs the broker terminal for the
# requested server, writes the start config carrying the login, and launches MT5 with BridgeEA.
# Restart recovery is handled by the API (persisted session resume + one guarded reconnect).

echo "[mt5-bridge] Starting FastAPI MT5 BridgeEA server on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &
API_PID=$!

# s6-overlay /init must be PID 1, but nothing else may kill the API out from under the container.
trap 'kill -TERM $API_PID 2>/dev/null' TERM INT
/init &
INIT_PID=$!

wait $API_PID || true
echo "[mt5-bridge] API exited; stopping container"
kill -TERM $INIT_PID 2>/dev/null || true
exit 1