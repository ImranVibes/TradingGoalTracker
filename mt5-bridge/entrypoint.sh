#!/bin/bash
set -e

export WINEDLLOVERRIDES="mscoree,mshtml="
rm -f /tmp/.X99-lock
Xvfb :99 -screen 0 1024x768x16 -ac &
sleep 2

find_mt5_exe() {
  find "/root/.wine/drive_c" -maxdepth 4 -iname "terminal64.exe" 2>/dev/null | head -n 1
}

(
  MT5_EXE=$(find_mt5_exe)
  if [ -z "$MT5_EXE" ]; then
    echo "[mt5-bridge] Installing FP Markets MetaTrader 5 terminal in background..."
    wine /app/mt5setup.exe /auto &
    for i in $(seq 1 150); do
      MT5_EXE=$(find_mt5_exe)
      if [ -n "$MT5_EXE" ]; then
        echo "[mt5-bridge] MT5 installed successfully at: $MT5_EXE"
        break
      fi
      sleep 2
    done
    sleep 4
  fi

  if [ -n "$MT5_EXE" ]; then
    echo "[mt5-bridge] MT5 terminal ready at: $MT5_EXE (will be managed by Python MetaTrader5.initialize)"
  else
    echo "[mt5-bridge] ERROR: terminal64.exe not found after installer."
  fi
) &

echo "[mt5-bridge] Starting FastAPI MT5 bridge on port 8000..."
exec wine python -m uvicorn server:app --host 0.0.0.0 --port 8000
