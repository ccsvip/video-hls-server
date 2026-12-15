FROM python:3.12-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 appuser

WORKDIR /app
COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
RUN mkdir -p /app/data && chown -R appuser:appuser /app
USER appuser

ENV HOST=0.0.0.0 PORT=8000 DATA_DIR=/app/data
EXPOSE 8000
# api 与 worker 共用同一镜像，compose 中 worker 覆盖 command
CMD ["sh", "-c", "uvicorn app.main:app --host ${HOST} --port ${PORT}"]
