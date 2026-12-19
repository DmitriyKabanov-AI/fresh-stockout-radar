#!/usr/bin/env bash
set -Eeuo pipefail

SPARK_HOME="${SPARK_HOME:-$(python -c 'import pathlib,pyspark; print(pathlib.Path(pyspark.__file__).resolve().parent)')}"
if [[ ! -x "${SPARK_HOME}/bin/spark-class" ]]; then
  echo "Не найдена программа запуска Spark в ${SPARK_HOME}" >&2
  exit 1
fi

exec "${SPARK_HOME}/bin/spark-class" org.apache.spark.deploy.master.Master \
  --host "${SPARK_MASTER_HOST:-spark-master}" \
  --port "${SPARK_MASTER_PORT:-7077}" \
  --webui-port "${SPARK_MASTER_WEBUI_PORT:-8080}"
