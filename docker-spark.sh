#!/usr/bin/env bash
# Общий запуск Spark Master и сервисов engine из Docker Compose.
set -euo pipefail

SPARK_HOME="${SPARK_HOME:-$(python -c 'from pathlib import Path; import pyspark; print(Path(pyspark.__file__).parent)')}"
export SPARK_HOME

case "${1:-}" in
  master)
    exec "$SPARK_HOME/bin/spark-class" org.apache.spark.deploy.master.Master \
      --host "${SPARK_MASTER_HOST:-spark-master}" --port 7077 --webui-port 8080
    ;;
  engine)
    # Worker регистрируется в Standalone. Локальные ETL-задачи запускает сервис на 8002.
    ;;
  *)
    echo "Usage: bash $0 {master|engine}" >&2
    exit 2
    ;;
esac

mkdir -p "${SPARK_LOCAL_DIRS:-/app/data/spark-temp}"

pids=()
stop_children() {
  trap - TERM INT EXIT
  if (( ${#pids[@]} )); then
    kill -TERM "${pids[@]}" 2>/dev/null || true
    wait || true
  fi
}
trap stop_children EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

"$SPARK_HOME/bin/spark-class" org.apache.spark.deploy.worker.Worker \
  --host "${SPARK_WORKER_HOST:-engine}" --cores "${SPARK_WORKER_CORES:-6}" \
  --memory "${SPARK_WORKER_MEMORY:-18g}" --webui-port 8081 \
  "${SPARK_MASTER_URL:-spark://spark-master:7077}" &
pids+=("$!")
python -m uvicorn scripts.engine:create_worker --factory --host 0.0.0.0 --port 8001 &
pids+=("$!")
python -m scripts.engine spark-service &
pids+=("$!")

# Выход любого процесса завершает контейнер для перезапуска всей группы.
wait -n "${pids[@]}"
exit 1
