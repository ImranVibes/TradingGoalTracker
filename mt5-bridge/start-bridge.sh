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

  MT5_PID=$(pgrep -u abc terminal64.exe | head -n 1)
  MT5_DISP=$(tr '\0' '\n' < /proc/$MT5_PID/environ 2>/dev/null | grep '^DISPLAY=' | cut -d= -f2 || true)
  MT5_DISP="${MT5_DISP:-:1}"
  echo "[mt5-bridge] Detected terminal64.exe PID=$MT5_PID DISPLAY=$MT5_DISP" >> /tmp/winpy64.log

  su -s /bin/bash abc -c '
    export WINEPREFIX=/config/.wine WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml="
    export DISPLAY="'"$MT5_DISP"'"
    if [ ! -d "/config/.wine/drive_c/Python311/Lib/site-packages/MetaTrader5" ]; then
      mkdir -p /config/.wine/drive_c/Python311
      cp -r /opt/winpy64/* /config/.wine/drive_c/Python311/
      wine "C:\Python311\python.exe" "C:\Python311\get-pip.py" --no-warn-script-location
      wine "C:\Python311\python.exe" -m pip install --no-cache-dir "numpy==1.26.4" MetaTrader5 rpyc
    fi
    echo "[mt5-bridge] Starting 64-bit Wine Python RPyC server on port 8002 (DISPLAY=$DISPLAY)..."
    exec wine "C:\Python311\python.exe" "C:\Python311\rpyc_srv.py"
  ' >> /tmp/winpy64.log 2>&1
) &

echo "[mt5-bridge] Starting FastAPI MT5 bridge on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

# s6-overlay /init MUST run as PID 1
exec /init
