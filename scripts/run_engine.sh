#!/usr/bin/env bash
set -Eeuo pipefail

SPARK_HOME="${SPARK_HOME:-$(python -c 'import pathlib,pyspark; print(pathlib.Path(pyspark.__file__).resolve().parent)')}"
if [[ ! -x "${SPARK_HOME}/bin/spark-class" ]]; then
  echo "Не найдена программа запуска Spark в ${SPARK_HOME}" >&2
  exit 1
fi

mkdir -p "${SPARK_LOCAL_DIRS:-/app/data/spark-temp}" /tmp/spark-worker

"${SPARK_HOME}/bin/spark-class" org.apache.spark.deploy.worker.Worker \
  "${SPARK_MASTER_URL:-spark://spark-master:7077}" \
  --host "${SPARK_WORKER_HOST:-engine}" \
  --port "${SPARK_WORKER_PORT:-7078}" \
  --webui-port "${SPARK_WORKER_WEBUI_PORT:-8081}" \
  --cores "${SPARK_WORKER_CORES:-6}" \
  --memory "${SPARK_WORKER_MEMORY:-22g}" \
  --work-dir /tmp/spark-worker &
SPARK_PID=$!

uvicorn scripts.worker:app --host 0.0.0.0 --port 8001 &
API_PID=$!

terminate_children() {
  kill "${SPARK_PID}" "${API_PID}" 2>/dev/null || true
  wait "${SPARK_PID}" "${API_PID}" 2>/dev/null || true
}
trap terminate_children EXIT INT TERM

set +e
wait -n "${SPARK_PID}" "${API_PID}"
STATUS=$?
set -e
exit "${STATUS}"
