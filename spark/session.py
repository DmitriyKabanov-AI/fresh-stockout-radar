"""Создание SparkSession для Standalone-кластера и для локальных тестов."""
from __future__ import annotations

import os

from scripts.config import DATA, SPARK_STATE


def build_session(app_name: str):
    from pyspark.sql import SparkSession

    master = os.getenv("SPARK_MASTER", "spark://spark-master:7077")
    driver_memory = os.getenv("SPARK_DRIVER_MEMORY", "2g")
    # Размер кучи драйвера задаётся до старта JVM, позже он не меняется.
    os.environ["PYSPARK_SUBMIT_ARGS"] = f"--driver-memory {driver_memory} pyspark-shell"
    (DATA / "spark-temp").mkdir(parents=True, exist_ok=True)
    SPARK_STATE.mkdir(parents=True, exist_ok=True)

    conf = {
        "spark.driver.memory": driver_memory,
        "spark.driver.maxResultSize": "512m",
        "spark.sql.shuffle.partitions": os.getenv("SPARK_SHUFFLE_PARTITIONS", "256"),
        "spark.sql.adaptive.enabled": "true",
        "spark.sql.session.timeZone": "UTC",
        "spark.sql.parquet.compression.codec": "zstd",
        "spark.network.timeout": "600s",
        "spark.executor.heartbeatInterval": "60s",
        "spark.local.dir": str(DATA / "spark-temp"),
        "spark.eventLog.enabled": "true",
        "spark.eventLog.dir": SPARK_STATE.as_uri(),
        "spark.ui.port": os.getenv("SPARK_UI_PORT", "4040"),
        "spark.ui.showConsoleProgress": "false",
    }
    if not master.startswith("local"):
        conf |= {
            "spark.submit.deployMode": "client",
            "spark.driver.host": os.getenv("SPARK_DRIVER_HOST", "notebook"),
            "spark.driver.bindAddress": "0.0.0.0",
            "spark.driver.port": os.getenv("SPARK_DRIVER_PORT", "37001"),
            "spark.blockManager.port": os.getenv("SPARK_BLOCKMANAGER_PORT", "37002"),
            "spark.executor.memory": os.getenv("SPARK_EXECUTOR_MEMORY", "16g"),
            "spark.executor.cores": os.getenv("SPARK_EXECUTOR_CORES", "6"),
            "spark.cores.max": os.getenv("SPARK_CORES_MAX", "6"),
        }
    builder = SparkSession.builder.appName(app_name).master(master)
    for key, value in conf.items():
        builder = builder.config(key, value)
    spark = builder.getOrCreate()
    spark.sparkContext.setLogLevel("WARN")
    return spark


def describe(spark) -> dict:
    """Фактические параметры приложения для раздела «Расчёт»."""
    sc, conf = spark.sparkContext, spark.sparkContext.getConf()
    return {
        "spark_version": spark.version, "master": sc.master, "app_id": sc.applicationId,
        "parallelism": sc.defaultParallelism,
        "shuffle_partitions": int(spark.conf.get("spark.sql.shuffle.partitions")),
        "driver_memory": conf.get("spark.driver.memory"),
        "executor_memory": conf.get("spark.executor.memory"),
        "executor_cores": conf.get("spark.executor.cores"),
    }
