#!/bin/bash
set -e

rm -f /tmp/.X99-lock
Xvfb :99 -screen 0 1024x768x16 -ac &
sleep 2

MT5_DIR="/root/.wine/drive_c/Program Files/MetaTrader 5"
MT5_EXE="${MT5_DIR}/terminal64.exe"

if [ ! -f "$MT5_EXE" ]; then
  echo "[mt5-bridge] Installing MetaTrader 5 terminal..."
  wine /app/mt5setup.exe /auto &
  for i in $(seq 1 90); do
    if [ -f "$MT5_EXE" ]; then
      echo "[mt5-bridge] MT5 installed successfully."
      break
    fi
    sleep 2
  done
  sleep 5
fi

if [ -f "$MT5_EXE" ]; then
  echo "[mt5-bridge] Starting terminal64.exe..."
  wine "$MT5_EXE" /portable &
  sleep 6
else
  echo "[mt5-bridge] WARNING: terminal64.exe not found yet; /connect will retry initialization."
fi

echo "[mt5-bridge] Starting FastAPI MT5 bridge on port 8000..."
exec wine python -m uvicorn server:app --host 0.0.0.0 --port 8000
