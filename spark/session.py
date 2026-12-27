"""Создание SparkSession для Standalone-кластера и для локальных тестов."""
from __future__ import annotations

import os
import logging
import threading

from scripts.storage import DATA, SPARK_STATE

log = logging.getLogger("radar.spark")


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
    log.info("Spark: запуск JVM (%s; heap %s)", master, driver_memory)
    spark = builder.getOrCreate()
    log.info("Spark: JVM готова, app=%s, UI=%s", spark.sparkContext.applicationId, spark.sparkContext.uiWebUrl)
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


class spark_progress:
    """Heartbeat via status tracker; task counts describe active stages, not global %."""
    def __init__(self, spark):
        self.spark = spark
        self.done = threading.Event()
        self.thread = threading.Thread(target=self._run, daemon=True)

    def start(self):
        self.thread.start()

    def stop(self):
        self.done.set()
        self.thread.join(timeout=3)

    def _run(self):
        interval = max(10, int(os.getenv("RADAR_PROGRESS_SECONDS", "30")))
        while not self.done.wait(interval):
            try:
                tracker = self.spark.sparkContext.statusTracker()
                jobs = tracker.getActiveJobsIds()
                stages = []
                for sid in tracker.getActiveStageIds():
                    info = tracker.getStageInfo(sid)
                    if info is not None:
                        stages.append(f"stage {sid}: {info.numCompletedTasks}/{info.numTasks} tasks; active={info.numActiveTasks}, failed={info.numFailedTasks}")
                log.info("Spark heartbeat: jobs=%s | %s", jobs, " | ".join(stages) or "нет активных задач в этот момент")
            except Exception as exc:
                log.warning("Spark heartbeat: status tracker недоступен: %s", exc)
