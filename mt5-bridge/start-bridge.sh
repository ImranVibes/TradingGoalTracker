#!/bin/bash
# The bridge starts the API and NOTHING else.
#
# Terminal lifecycle belongs to POST /connect: that path installs the broker terminal for the
# requested server, writes the start config carrying the login, and launches MT5 with BridgeEA.
# Every attempt to "help" here raced the base image (its mt5setup auto-install, its own stock
# terminal) and turned a working session into a crash loop. Restart recovery is handled by the
# API: the persisted session resume plus one guarded reconnect.

echo "[mt5-bridge] Starting FastAPI MT5 BridgeEA server on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

# s6-overlay /init MUST run as PID 1
exec /init