FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PROJECT_ROOT=/app \
    PYTHONPATH=/app \
    OPENBLAS_NUM_THREADS=1 \
    MKL_NUM_THREADS=1

# tini корректно завершает JVM и Python при остановке контейнера.
RUN apt-get update \
 && apt-get install -y --no-install-recommends bash curl libgomp1 openjdk-17-jre-headless procps tini \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY scripts scripts
COPY spark spark
COPY db db
COPY utils utils
RUN chmod +x scripts/*.sh \
 && mkdir -p data/raw data/processed data/reference models/artifacts models/notebooks spark-state

ENTRYPOINT ["tini", "--"]
