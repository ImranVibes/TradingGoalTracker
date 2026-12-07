#!/bin/bash
# The bridge owns the MT5 terminal lifecycle.
#
# A stock-image launcher keeps its own terminal (and installer) running in this Wine session. Our
# terminal then never gets to launch, and the one that does start has no BridgeEA, recompiles the
# stock MQL5 library and kills the expert mid-init. So: wait for a snapshot if one is coming,
# then take the session over deliberately and hold it.

INI="/config/.wine/drive_c/mt5_autologin.ini"

find_terminal() {
  # The install that hosts BridgeEA wins; EXNESS/FP installs are preferred among those.
  local with_ea=""
  for exe in /config/.wine/drive_c/Program\ Files/*/terminal64.exe; do
    [ -f "$exe" ] || continue
    if [ -f "$(dirname "$exe")/MQL5/Experts/BridgeEA.ex5" ]; then with_ea="$with_ea $exe"; fi
  done
  for exe in $with_ea; do
    case "$(echo "$exe" | tr "A-Z" "a-z")" in *exness*|*fpmarkets*|*fp*) echo "$exe"; return ;; esac
  done
  for exe in $with_ea; do echo "$exe"; return; done
  for exe in /config/.wine/drive_c/Program\ Files/*/terminal64.exe; do
    [ -f "$exe" ] || continue
    case "$exe" in *"/Program Files/MetaTrader 5/"*) continue ;; esac
    echo "$exe"; return
  done
}

terminal_pids() { pgrep -u abc -f terminal64.exe 2>/dev/null | tr "\n" " "; }

kill_all_stock_processes() {
  pkill -TERM -u abc -f mt5setup.exe 2>/dev/null || true
  pkill -TERM -u abc -f "setup.exe" 2>/dev/null || true
  pkill -TERM -u abc -f terminal64.exe 2>/dev/null || true
  sleep 4
  pkill -9 -u abc -f terminal64.exe 2>/dev/null || true
  pkill -9 -u abc -f "setup.exe" 2>/dev/null || true
  sleep 3
}

echo "[mt5-bridge] Starting FastAPI MT5 BridgeEA server on port 8000..."
uvicorn server:app --host 0.0.0.0 --port 8000 &

(
  # 1. Give a base-image login a bounded chance to produce a snapshot (it also downloads history
  #    we need later). Once we see one, that terminal has done its job and we take over.
  i=0
  while [ $i -lt 40 ]; do
    if find /config/.wine/drive_c -maxdepth 7 -name snapshot.json -path "*bridge*" 2>/dev/null | grep -q .; then
      echo "[mt5-bridge] initial snapshot seen after $((i*5))s"
      break
    fi
    sleep 5; i=$((i+1))
  done
  sleep 5

  # 2. Own the session: no stock terminal, no background installer.
  kill_all_stock_processes

  EXE=$(find_terminal)
  if [ -z "$EXE" ]; then echo "[mt5-bridge] no terminal installed yet"; exit 0; fi
  if [ ! -f "$INI" ]; then echo "[mt5-bridge] no persisted login yet"; exit 0; fi
  WIN_EXE="C:$(echo "$EXE" | sed "s#^/config/.wine/drive_c##" | tr "/" "\\")"
  echo "[mt5-bridge] launching broker terminal: $WIN_EXE"
  su -s /bin/bash abc -c "WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES=\"mscoree,mshtml=\" wine \"$WIN_EXE\" /portable \"/config:C:\\\\mt5_autologin.ini\"" &

  # 3. Hold the session: anything the image starts behind our back gets replaced.
  held=0
  while [ $held -lt 40 ]; do
    sleep 15
    pids=$(terminal_pids)
    if [ -n "$pids" ] && ! ps -o args= -p $pids 2>/dev/null | grep -qi "$(basename "$(dirname "$EXE")" | sed "s/ /./g")"; then
      echo "[mt5-bridge] foreign terminal took the session; replacing: $(ps -o args= -p $pids | head -2)"
      kill_all_stock_processes
      su -s /bin/bash abc -c "WINEPREFIX=/config/.wine DISPLAY=:1 WINEDEBUG=-all WINEDLLOVERRIDES=\"mscoree,mshtml=\" wine \"$WIN_EXE\" /portable \"/config:C:\\\\mt5_autologin.ini\"" &
    fi
    held=$((held+1))
  done
) &

# s6-overlay /init MUST run as PID 1
exec /init