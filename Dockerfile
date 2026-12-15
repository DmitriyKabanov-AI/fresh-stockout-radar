FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 PROJECT_ROOT=/app PYTHONPATH=/app OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4 MKL_NUM_THREADS=1
RUN apt-get update && apt-get install -y --no-install-recommends bash openjdk-17-jre-headless libgomp1 procps curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY scripts scripts
COPY spark spark
COPY db db
RUN chmod +x /app/scripts/run_engine.sh /app/scripts/run_spark_master.sh
RUN mkdir -p /app/data/raw /app/data/processed /app/models/artifacts /app/models/notebooks /app/spark-state
