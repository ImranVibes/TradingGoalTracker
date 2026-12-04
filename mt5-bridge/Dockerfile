FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
ENV WINEPREFIX=/root/.wine
ENV WINEARCH=win64
ENV WINEDEBUG=-all
ENV DISPLAY=:99

RUN dpkg --add-architecture i386 && \
    apt-get update && \
    apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      wget \
      xvfb \
      wine \
      wine64 \
      wine32:i386 \
      winbind \
      winetricks \
      cabextract \
      procps \
      xauth && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Initialize 64-bit Wine prefix, install vcrun2022 (for ucrtbase.dll.crealf), and install Windows Python 3.11
RUN Xvfb :99 -screen 0 1024x768x16 & \
    XVFB_PID=$!; \
    sleep 2; \
    wineboot --init; \
    wineserver -w; \
    winetricks -q vcrun2022; \
    wineserver -w; \
    wget -q https://www.python.org/ftp/python/3.11.9/python-3.11.9-amd64.exe -O /tmp/python-setup.exe && \
    wine /tmp/python-setup.exe /quiet InstallAllUsers=1 PrependPath=1 Include_test=0 && \
    wineserver -w && \
    rm -f /tmp/python-setup.exe && \
    kill $XVFB_PID || true

# Install Python dependencies inside Wine (pin numpy<2 for Wine ucrtbase compatibility)
RUN wine python -m pip install --no-cache-dir --upgrade pip && \
    wine python -m pip install --no-cache-dir "numpy==1.26.4" MetaTrader5 fastapi uvicorn pydantic && \
    wineserver -w

# Download and install official FP Markets MetaTrader 5 terminal during image build
RUN wget -q https://download.mql5.com/cdn/web/first.prudential.markets/mt5/fpmarkets5setup.exe -O /app/mt5setup.exe && \
    Xvfb :99 -screen 0 1024x768x16 -ac & \
    XVFB_PID=$!; \
    sleep 2; \
    wine /app/mt5setup.exe /auto & \
    for i in $(seq 1 90); do \
      if find "/root/.wine/drive_c/Program Files" -maxdepth 3 -iname "terminal64.exe" 2>/dev/null | grep -q .; then \
        echo "MT5 installed during build"; \
        break; \
      fi; \
      sleep 2; \
    done; \
    sleep 5; \
    wineserver -k || true; \
    kill $XVFB_PID || true

COPY server.py /app/server.py
COPY entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/health || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
