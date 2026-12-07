#!/bin/bash
# The bridge owns the MT5 terminal.
#
# The base image auto-runs its own "mt5setup.exe /auto" on every boot. That reinstalls a stock
# MetaQuotes terminal which holds the Wine session and recompiles 131 MQL5 files on first launch -
# killing BridgeEA mid-init - while the Exness install that carries our EA never starts. So: stop the
# installer, launch the broker install with the persisted login, and hold the session.
#
# If no login is persisted yet, this stays out of the way: POST /connect installs the terminal and
# writes the login before anything is launched.

INI="/config/.wine/drive_c/mt5_autologin.ini"

find_terminal() {
  # Paths contain spaces, so candidates are newline separated (a plain `for` would look for
  # "C:\Program" and match nothing).
  local exness="" other=""
  while IFS= read -r exe; do
    [ -n "$exe" ] || continue
    # Stock MetaTrader installs (no broker suffix) never carry our EA path context.
    case "$(dirname "$exe")" in
      *"/Program Files/MetaTrader 5") continue ;;
    esac
    [ -f "$(dirname "$exe")/MQL5/Experts/BridgeEA.ex5" ] || continue
    case "$exe" in
      *EXNESS*) [ -z "$exness" ] && exness="$exe" ;;
      *) [ -z "$other" ] && other="$exe" ;;
    esac
  done <<< "$(ls -d /config/.wine/drive_c/Program\ Files/*/terminal64.exe 2>/dev/null)"
  [ -n "$exness" ] && { echo "$exness"; return; }
  echo "$other"
}

stop_stock() {
  pkill -TERM -u abc -f mt5setup.exe 2>/dev/null || true
  pkill -TERM -u abc -f "Program Files/MetaTrader 5/terminal64.exe" 2>/dev/null || true
  sleep 3
  pkill -9 -u abc -f mt5setup.exe 2>/dev/null || true
  pkill -9 -u abc -f "/MetaTrader 5/terminal64.exe" 2>/dev/null || true
}

launch_ours() {
  local exe="$1"
  local win="C:$(echo "$exe" | sed "s#^/config/.wine/drive_c##" | tr "/" "\\")"
  echo "[mt5-bridge] launching $win"
  su -s /bin/bash abc -c "WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES=\"mscoree,mshtml=\" wine \"$win\" /portable \"/config:C:\\\\mt5_autologin.ini\"" &
}

if [ "$1" = "--resolve-only" ]; then echo "find_terminal=[$(find_terminal)]"; exit 0; fi

echo "[mt5-bridge] Starting FastAPI MT5 BridgeEA server on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

(
  sleep 25
  EXE=$(find_terminal)
  if [ -z "$EXE" ] || [ ! -f "$INI" ]; then
    echo "[mt5-bridge] no persisted login yet; POST /connect owns startup"
    exit 0
  fi
  stop_stock
  sleep 2
  launch_ours "$EXE"
  OWN=$(dirname "$EXE")
  i=0
  while [ $i -lt 100 ]; do
    sleep 12
    pkill -TERM -u abc -f mt5setup.exe 2>/dev/null || true
    foreign=$(ps -eo pid,args | grep "terminal64.exe" | grep -v "$OWN" | grep -v grep | awk '{print $1}')
    if [ -n "$foreign" ]; then
      echo "[mt5-bridge] foreign terminal took the session; replacing"
      echo "$foreign" | xargs -r kill -9 2>/dev/null || true
      sleep 3
      launch_ours "$EXE"
    elif [ -z "$(pgrep -u abc -f terminal64.exe)" ]; then
      echo "[mt5-bridge] our terminal exited; relaunching"
      sleep 5
      launch_ours "$EXE"
    fi
    i=$((i+1))
  done
) &

# s6-overlay /init MUST run as PID 1
exec /init