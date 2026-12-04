FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
ENV WINEPREFIX=/root/.wine
ENV WINEARCH=win64
ENV WINEDEBUG=-all
ENV WINEDLLOVERRIDES="mscoree,mshtml="
ENV DISPLAY=:99

RUN dpkg --add-architecture i386 && \
    apt-get update && \
    apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      wget \
      gnupg2 \
      xvfb \
      winbind \
      cabextract \
      unzip \
      procps \
      xauth && \
    mkdir -p /etc/apt/keyrings && \
    wget -qO /etc/apt/keyrings/winehq-archive.key https://dl.winehq.org/wine-builds/winehq.key && \
    wget -qNP /etc/apt/sources.list.d/ https://dl.winehq.org/wine-builds/ubuntu/dists/noble/winehq-noble.sources && \
    apt-get update && \
    apt-get install -y --install-recommends winehq-stable && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Initialize 64-bit Wine prefix and install Windows Python 3.11
RUN Xvfb :99 -screen 0 1024x768x24 -ac & \
    XVFB_PID=$!; \
    sleep 2; \
    wineboot --init; \
    wineserver -w; \
    wget -q https://www.python.org/ftp/python/3.11.9/python-3.11.9-amd64.exe -O /tmp/python-setup.exe && \
    wine /tmp/python-setup.exe /quiet InstallAllUsers=1 PrependPath=1 Include_test=0 && \
    wineserver -w && \
    rm -f /tmp/python-setup.exe && \
    kill $XVFB_PID || true

# Install Python dependencies inside Wine
RUN wine python -m pip install --no-cache-dir --upgrade pip && \
    wine python -m pip install --no-cache-dir "numpy==1.26.4" MetaTrader5 fastapi uvicorn pydantic && \
    wineserver -w

# Download official MetaTrader 5 installer
RUN wget -q https://download.mql5.com/cdn/web/metaquotes.software.corp/mt5/mt5setup.exe -O /app/mt5setup.exe

COPY server.py /app/server.py
COPY entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/health || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
