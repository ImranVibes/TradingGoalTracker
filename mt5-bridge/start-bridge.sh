#!/bin/bash
set -e

# Start gmag11/metatrader5_vnc's s6-overlay init in background
/init &

# Ensure mt5linux 0.1.9 stays pinned if /config/.local gets populated
(
  for i in $(seq 1 30); do
    if [ -f /config/.local/lib/python3.11/site-packages/mt5linux/metatrader5.py ]; then
      if grep -q "code = f'mt5.copy_rates_from" /config/.local/lib/python3.11/site-packages/mt5linux/metatrader5.py 2>/dev/null; then
        echo "[mt5-bridge] Downgrading broken mt5linux 1.1.1 -> 0.1.9 in /config/.local..."
        pip3 install --no-cache-dir --break-system-packages --no-deps --force-reinstall "mt5linux==0.1.9" || true
      fi
      break
    fi
    sleep 2
  done
) &

echo "[mt5-bridge] Starting FastAPI MT5 bridge on port 8000..."
exec uvicorn server:app --host 0.0.0.0 --port 8000
