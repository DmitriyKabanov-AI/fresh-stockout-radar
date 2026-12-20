#!/usr/bin/env bash
set -euo pipefail

SPARK_HOME="${SPARK_HOME:-$(python -c 'from pathlib import Path; import pyspark; print(Path(pyspark.__file__).parent)')}"
export SPARK_HOME
exec "$SPARK_HOME/bin/spark-class" org.apache.spark.deploy.master.Master \
  --host "${SPARK_MASTER_HOST:-spark-master}" --port 7077 --webui-port 8080
