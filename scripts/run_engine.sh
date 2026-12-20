#!/usr/bin/env bash
# Spark Worker и сервис обучения в одном контейнере: память нужна им по очереди.
set -euo pipefail
SPARK_HOME="$(python -c 'import os, pyspark; print(os.path.dirname(pyspark.__file__))')"
export SPARK_HOME

"$SPARK_HOME/bin/spark-class" org.apache.spark.deploy.worker.Worker \
  --host "${SPARK_WORKER_HOST:-engine}" \
  --port "${SPARK_WORKER_PORT:-7078}" \
  --webui-port "${SPARK_WORKER_WEBUI_PORT:-8081}" \
  --cores "${SPARK_WORKER_CORES:-6}" \
  --memory "${SPARK_WORKER_MEMORY:-18g}" \
  --work-dir /tmp/spark-work \
  "${SPARK_MASTER_URL:-spark://spark-master:7077}" &

uvicorn scripts.worker:create_worker --factory --host 0.0.0.0 --port "${ENGINE_PORT:-8001}" &

trap 'kill $(jobs -p) 2>/dev/null || true' TERM INT EXIT
# Если упал любой из процессов, контейнер перезапускается целиком.
wait -n
exit 1
