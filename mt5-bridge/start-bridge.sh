#!/bin/bash
# The bridge starts the API only.
#
# Terminal lifecycle belongs to POST /connect: that path installs the broker terminal for the
# requested server, writes the start config that carries the login, and launches MT5 with our EA.
# Attempting to "help" from here fought the base image's own installer and left drive C without a
# terminal at all. Restart recovery is handled by the API (session resume + one guarded reconnect).

echo "[mt5-bridge] Starting FastAPI MT5 BridgeEA server on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

# s6-overlay /init MUST run as PID 1
exec /init