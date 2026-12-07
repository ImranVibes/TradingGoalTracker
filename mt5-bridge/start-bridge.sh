#!/bin/bash
# The bridge owns the MT5 terminal lifecycle.
#
# The base image auto-runs its own "mt5setup.exe /auto" on every boot. That installs a stock
# MetaQuotes terminal, has no BridgeEA, and its first launch recompiles 131 MQL5 files - which
# kills the expert mid-init. So kill the installer (twice: it respawns after our first attempt)
# and any stock terminal, then launch the broker install that hosts our EA and hold the session.

INI="/config/.wine/drive_c/mt5_autologin.ini"

find_terminal() {
  # Globs containing spaces are NOT split by a for loop, so the candidate list is newline
  # separated and read with IFS= (a plain `for` would look for "C:\Program" and find nothing).
  local with_ea=""
  for exe in /config/.wine/drive_c/Program\ Files/*/terminal64.exe; do
    [ -f "$exe" ] || continue
    if [ -f "$(dirname "$exe")/MQL5/Experts/BridgeEA.ex5" ]; then with_ea="$with_ea $exe"; fi
  done
  while IFS= read -r exe; do
    [ -n "$exe" ] || continue
    case "$(echo "$exe" | tr "A-Z" "a-z")" in *exness*|*fpmarkets*) echo "$exe"; return ;; esac
  done <<< "$with_ea"
  echo "$with_ea" | head -1
}

stop_stock() {
  pkill -TERM -u abc -f mt5setup.exe 2>/dev/null || true
  pkill -TERM -u abc -f terminal64.exe 2>/dev/null || true
  sleep 3
  pkill -9 -u abc -f mt5setup.exe 2>/dev/null || true
  pkill -9 -u abc -f terminal64.exe 2>/dev/null || true
  sleep 1
}

launch_ours() {
  local exe="$1"
  local win="C:$(echo "$exe" | sed "s#^/config/.wine/drive_c##" | tr "/" "\\")"
  echo "[mt5-bridge] launching $win"
  su -s /bin/bash abc -c "WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES=\"mscoree,mshtml=\" wine \"$win\" /portable \"/config:C:\\\\mt5_autologin.ini\"" &
}

if [ "$1" = "--resolve-only" ]; then
  echo "find_terminal=[$(find_terminal)]"
  exit 0
fi

echo "[mt5-bridge] Starting FastAPI MT5 BridgeEA server on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

(
  # 1. Let the image finish its own install first. Killing it mid-install leaves drive C without
  #    any terminal, and nothing to launch (which is exactly how the bridge ended up empty).
  i=0
  while [ $i -lt 90 ]; do
    EXE=$(find_terminal)
    if [ -n "$EXE" ]; then break; fi
    sleep 5; i=$((i+1))
  done
  if [ -z "$EXE" ]; then
    echo "[mt5-bridge] no BridgeEA install appeared; leaving terminal management to the API"
    exit 0
  fi
  echo "[mt5-bridge] install ready after $((i*5))s: $EXE"

  # 2. Only now stop the installer and any stock terminal it left behind.
  stop_stock
  EXE=$(find_terminal)
  if [ -z "$EXE" ]; then echo "[mt5-bridge] install vanished; waiting for the API"; exit 0; fi

  if [ ! -f "$INI" ]; then
    echo "[mt5-bridge] no persisted login yet; waiting for the API to connect"
    exit 0
  fi

  launch_ours "$EXE"
  OWN_DIR=$(dirname "$EXE")

  # Hold the session: the image keeps trying, and anything that is not our install gets replaced.
  i=0
  while [ $i -lt 80 ]; do
    sleep 10
    pkill -TERM -u abc -f mt5setup.exe 2>/dev/null || true
    others=$(ps -eo pid,args | grep -i "terminal64.exe" | grep -v "$OWN_DIR" | grep -v grep | awk '{print $1}')
    if [ -n "$others" ]; then
      echo "[mt5-bridge] foreign terminal(s) running; replacing: $others"
      echo "$others" | xargs -r kill -9 2>/dev/null || true
      sleep 3
      launch_ours "$EXE"
    fi
    if [ -z "$(pgrep -u abc -f terminal64.exe)" ]; then
      echo "[mt5-bridge] our terminal exited; relaunching"
      sleep 5
      launch_ours "$EXE"
    fi
    i=$((i+1))
  done
) &

# s6-overlay /init MUST run as PID 1
exec /init