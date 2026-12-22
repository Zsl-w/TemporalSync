FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HIFI_DATA_DIR=/data

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt \
    && babeldoc --warmup

COPY app.py run_job.py selective_filter.py status.py ticket.py title_align.py ./

RUN useradd --create-home --uid 10001 worker \
    && mkdir -p /data \
    && chown -R worker /data \
    && cp -r /root/.cache /home/worker/.cache 2>/dev/null || true \
    && chown -R worker /home/worker
USER worker
VOLUME ["/data"]
EXPOSE 8765

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8765", "--proxy-headers"]
