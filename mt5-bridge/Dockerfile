FROM gmag11/metatrader5_vnc:latest

USER root

# Switch to Wine Staging 11.10 (fixes NtRaiseHardError / debugger check on 2026 MT5 builds)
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

# FastAPI bridge deps + pre-stage broker MT5 installers (each carries its own servers.dat)
RUN pip3 install --no-cache-dir --break-system-packages fastapi uvicorn pydantic && \
    curl -fsSL "https://download.mql5.com/cdn/web/first.prudential.markets/mt5/fpmarkets5setup.exe" -o /opt/fpmarkets5setup.exe && \
    curl -fsSL "https://download.mql5.com/cdn/web/exness.technologies.ltd/mt5/exness5setup.exe" -o /opt/exness5setup.exe

WORKDIR /app
COPY BridgeEA.mq5 /app/BridgeEA.mq5
COPY server.py /app/server.py
COPY start-bridge.sh /app/start-bridge.sh
RUN chmod +x /app/start-bridge.sh

EXPOSE 8000 3000

# /health answers 200 whenever the API process is serving, which is exactly what this probe
# certifies. MT5 login state is NOT part of container health: the terminal is started on demand
# by POST /connect, so a "not connected" state would otherwise mark a perfectly working API
# unhealthy and make Coolify look like the bridge is broken.
HEALTHCHECK --interval=30s --timeout=10s --start-period=180s --retries=5 \
  CMD curl -fsS http://127.0.0.1:8000/health || exit 1

ENTRYPOINT ["/app/start-bridge.sh"]
