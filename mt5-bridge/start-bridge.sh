#!/bin/bash
# API in the foreground (the container is healthy while uvicorn serves); /init keeps the Wine
# environment alive. s6 must be PID 1 but must not strip the API away: it starts every service
# registered in the image, which is what prepares the Wine prefix on a fresh /config volume.

echo "[mt5-bridge] Starting FastAPI MT5 BridgeEA server on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &
API_PID=$!

trap 'kill -TERM $API_PID 2>/dev/null; exit 0' TERM INT
/init &
INIT_PID=$!

# Wait for the API. If it dies, take the container down so Coolify restarts it.
wait $API_PID
STATUS=$?
echo "[mt5-bridge] API exited with status $STATUS; stopping container"
kill -TERM $INIT_PID 2>/dev/null || true
exit $STATUS