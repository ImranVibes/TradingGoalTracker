#!/bin/bash
set -e

# Ensure mt5linux 0.1.9 stays pinned and Wine Python uses numpy<2 (required by MetaTrader5 C extension)
(
  for i in $(seq 1 60); do
    if [ -f /config/.local/lib/python3.11/site-packages/mt5linux/metatrader5.py ]; then
      if grep -q "code = f'mt5.copy_rates_from" /config/.local/lib/python3.11/site-packages/mt5linux/metatrader5.py 2>/dev/null; then
        echo "[mt5-bridge] Downgrading broken mt5linux 1.1.1 -> 0.1.9 in /config/.local..."
        pip3 install --no-cache-dir --break-system-packages --no-deps --force-reinstall "mt5linux==0.1.9" || true
      fi
    fi

    WINE_PY="/config/.wine/drive_c/Program Files (x86)/Python39-32/python.exe"
    if [ -f "$WINE_PY" ] && [ -d "/config/.wine/drive_c/Program Files (x86)/Python39-32/lib/site-packages/MetaTrader5" ]; then
      if WINEPREFIX=/config/.wine wine "$WINE_PY" -c "import numpy; assert int(numpy.__version__.split('.')[0]) < 2" 2>/dev/null; then
        echo "[mt5-bridge] Wine Python numpy<2 OK."
      else
        echo "[mt5-bridge] Pinning Wine Python numpy==1.26.4 for MetaTrader5..."
        WINEPREFIX=/config/.wine wine "$WINE_PY" -m pip install --no-cache-dir --force-reinstall "numpy==1.26.4" || true
      fi
      break
    fi
    sleep 3
  done
) &

echo "[mt5-bridge] Starting FastAPI MT5 bridge on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

# s6-overlay /init MUST run as PID 1
exec /init
