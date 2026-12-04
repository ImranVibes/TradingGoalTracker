FROM gmag11/metatrader5_vnc:latest

USER root

# Switch to Wine Staging 11.10 (latest anti-debug/ntdll fixes for 2026 MT5 builds)
RUN mkdir -pm755 /etc/apt/keyrings && \
    curl -fsSL https://dl.winehq.org/wine-builds/winehq.key -o /etc/apt/keyrings/winehq-archive.key && \
    apt-get update && \
    apt-get remove -y winehq-stable wine-stable wine-stable-amd64 wine-stable-i386 && \
    apt-get install -y --install-recommends \
      winehq-staging=11.10~bookworm-1 \
      wine-staging=11.10~bookworm-1 \
      wine-staging-amd64=11.10~bookworm-1 \
      wine-staging-i386=11.10~bookworm-1 && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

# Pre-install mt5linux==0.1.9 (no-deps) + FastAPI bridge deps for Linux Python
RUN pip3 install --no-cache-dir --break-system-packages --no-deps "mt5linux==0.1.9" && \
    pip3 install --no-cache-dir --break-system-packages rpyc numpy fastapi uvicorn pydantic

# Pre-download 64-bit Windows embeddable Python 3.11.9 + get-pip.py (for modern 64-bit MetaTrader5 wheel)
RUN mkdir -p /opt/winpy64 && \
    curl -fsSL https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip -o /tmp/winpy64.zip && \
    python3 -m zipfile -e /tmp/winpy64.zip /opt/winpy64 && \
    rm -f /tmp/winpy64.zip && \
    sed -i 's/^#import site/import site/' /opt/winpy64/python311._pth && \
    curl -fsSL https://bootstrap.pypa.io/get-pip.py -o /opt/winpy64/get-pip.py

WORKDIR /app
COPY rpyc_srv.py /opt/winpy64/rpyc_srv.py
COPY server.py /app/server.py
COPY start-bridge.sh /app/start-bridge.sh
RUN chmod +x /app/start-bridge.sh

EXPOSE 8000 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=90s --retries=5 \
  CMD curl -fsS http://127.0.0.1:8000/health || exit 1

ENTRYPOINT ["/app/start-bridge.sh"]
