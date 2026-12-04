FROM gmag11/metatrader5_vnc:latest

USER root

# Pre-install mt5linux==0.1.9 (no-deps for Python 3.11) + FastAPI bridge deps
RUN pip3 install --no-cache-dir --break-system-packages --no-deps "mt5linux==0.1.9" && \
    pip3 install --no-cache-dir --break-system-packages rpyc numpy fastapi uvicorn pydantic

WORKDIR /app
COPY server.py /app/server.py
COPY start-bridge.sh /app/start-bridge.sh
RUN chmod +x /app/start-bridge.sh

EXPOSE 8000 3000

HEALTHCHECK --interval=20s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/health || exit 1

ENTRYPOINT ["/app/start-bridge.sh"]
