#!/bin/bash
set -e

# Wait for gmag11/metatrader5_vnc to finish installing MT5, then launch 64-bit Wine Python RPyC on port 8002
(
  for i in $(seq 1 90); do
    if [ -f "/config/.wine/drive_c/Program Files/MetaTrader 5/terminal64.exe" ] && pgrep -u abc terminal64.exe >/dev/null 2>&1; then
      break
    fi
    sleep 3
  done

  echo "[mt5-bridge] Setting up 64-bit Wine Python 3.11 + MetaTrader5..."
  su -s /bin/bash abc -c '
    export WINEPREFIX=/config/.wine WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml="
    if [ ! -d "/config/.wine/drive_c/Python311/Lib/site-packages/MetaTrader5" ]; then
      mkdir -p /config/.wine/drive_c/Python311
      cp -r /opt/winpy64/* /config/.wine/drive_c/Python311/
      wine "C:\Python311\python.exe" "C:\Python311\get-pip.py" --no-warn-script-location
      wine "C:\Python311\python.exe" -m pip install --no-cache-dir "numpy==1.26.4" MetaTrader5 rpyc
    fi
    echo "[mt5-bridge] Starting 64-bit Wine Python RPyC server on port 8002..."
    exec wine "C:\Python311\python.exe" -c "from rpyc.utils.server import ThreadedServer; from rpyc.core import SlaveService; ThreadedServer(SlaveService, hostname='0.0.0.0', port=8002, protocol_config={'allow_public_attrs': True, 'allow_all_attrs': True}).start()"
  ' >> /tmp/winpy64.log 2>&1
) &

echo "[mt5-bridge] Starting FastAPI MT5 bridge on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

# s6-overlay /init MUST run as PID 1
exec /init
