FROM python:3.12-slim
WORKDIR /app

COPY backend/src/data/catalog-seed.json ./backend/src/data/catalog-seed.json
COPY preview/server.py ./preview/server.py
COPY preview/public ./preview/public

ENV HOST=0.0.0.0
ENV PORT=8080
ENV PAYPAL_MODE=sandbox
ENV PAYPAL_DOMESTIC_INR_ALLOWED=false

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=4)" || exit 1

CMD ["python", "-u", "preview/server.py"]
