FROM gmag11/metatrader5_vnc:latest

USER root

RUN apt-get update && \
    apt-get install -y --no-install-recommends curl && \
    rm -rf /var/lib/apt/lists/*

# Pre-install mt5linux==0.1.9 (compatible with Python 3.11) + FastAPI bridge deps
RUN pip3 install --no-cache-dir --break-system-packages "mt5linux==0.1.9" fastapi uvicorn pydantic

WORKDIR /app
COPY server.py /app/server.py
COPY start-bridge.sh /app/start-bridge.sh
RUN chmod +x /app/start-bridge.sh

EXPOSE 8000 3000

HEALTHCHECK --interval=20s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/health || exit 1

ENTRYPOINT ["/app/start-bridge.sh"]
