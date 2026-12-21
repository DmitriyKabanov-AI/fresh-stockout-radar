"""Spark: сессия, проверка данных, признаки, EDA и независимая проверка метрик SQL."""
from __future__ import annotations

import os
from scripts.storage import DATA, SPARK_STATE
import logging
import math
import time
from scripts import storage as cfg
from scripts.storage import atomic_json, check_manifest, raw_files
from pathlib import Path
from scripts.storage import atomic_json, read_json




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





log = logging.getLogger("radar.spark")

REQUIRED = [
    *cfg.IDS, "dt", "sale_amount", "hours_sale", "stock_hour6_22_cnt",
    "hours_stock_status", "discount", "holiday_flag", "activity_flag",
    "precpt", "avg_temperature", "avg_humidity", "avg_wind_level",
]


class StageLog:
    """Журнал стадий: время, формула, входные поля, результат, число строк."""

    def __init__(self) -> None:
        self.rows: list[dict] = []
        self._t = time.perf_counter()

    def add(self, stage, expression, inputs, output, rows=None) -> None:
        now = time.perf_counter()
        self.rows.append({"stage": stage, "kind": "spark", "expression": expression,
                          "inputs": inputs, "output": output, "rows": rows,
                          "seconds": round(now - self._t, 3)})
        log.info("%s: %.1f с", stage, now - self._t)
        self._t = now


def prepare(mode: str = "real") -> dict:
    """mode=real читает FreshRetailNet-LT, mode=demo — синтетические данные."""
    from pyspark import StorageLevel
    from pyspark.sql import functions as F

    manifest = check_manifest() if mode == "real" else None
    spark = build_session("Fresh Stockout Radar · FreshRetailNet-LT")
    stages = StageLog()
    try:
        if mode == "real":
            parts = [spark.read.parquet(str(p)).withColumn("source_split", F.lit(s))
                     for s, p in raw_files().items()]
            source = parts[0].unionByName(parts[1])
        else:
            source = spark.read.parquet(str(cfg.PROCESSED / "synthetic.parquet"))
        missing = sorted(set(REQUIRED) - set(source.columns))
        if missing:
            raise ValueError(f"В датасете нет столбцов: {missing}")

        daily, quality = _validate(source, F, StorageLevel)
        stages.add("Чтение и проверка", "size(hours_*) = 24, status ∈ {0, 1}, sales ≥ 0",
                   "train.parquet, eval.parquet", "дневные строки без брака и дублей",
                   quality["rows_valid"])

        hourly_rows = quality["rows_valid"] * 24
        _write_facts(daily, F)
        stages.add("Разворот по часам", "posexplode(arrays_zip(hours_sale, hours_stock_status))",
                   "hours_sale, hours_stock_status", "processed/hourly, processed/daily",
                   hourly_rows)

        features = _features(daily, F)
        path = str(cfg.PROCESSED / "features")
        features.write.mode("overwrite").partitionBy("month").parquet(path)
        features = spark.read.parquet(path)
        stages.add("Признаки и метки",
                   "окна rangeBetween(−27, 0) по магазину и товару; метка = exists(цикл, x = 1)",
                   "дни ≤ t для признаков, t+1 и t+2 для метки", "processed/features",
                   features.count())

        eda = _eda(spark, daily, features, F)
        stages.add("Профили для интерфейса", "avg(oos) GROUP BY hour, city_id, month",
                   "processed/hourly", "artifacts/eda.json", None)

        meta = {
            "source": mode, "dataset": cfg.DATASET_REPO if mode == "real" else "synthetic",
            "revision": manifest["revision"] if manifest else None,
            "download_seconds": manifest["seconds"] if manifest else None,
            "target_window": cfg.TARGET_WINDOW, "feature_window_version": 2, "hourly_rows": hourly_rows,
            "cluster": describe(spark), "quality": quality, "stages": stages.rows,
            **eda.pop("scope"),
        }
        atomic_json(cfg.ART / "eda.json", eda)
        atomic_json(cfg.ART / "spark.json", meta)
        return meta
    finally:
        spark.stop()


# ── Проверка ────────────────────────────────────────────────────────────────
def _validate(source, F, StorageLevel):
    d = source.withColumn("dt", F.to_date("dt"))
    ok = (
        F.col("dt").isNotNull()
        & (F.size("hours_sale") == 24) & (F.size("hours_stock_status") == 24)
        & F.expr("forall(hours_stock_status, x -> x IS NOT NULL AND x IN (0, 1))")
        & F.expr("forall(hours_sale, x -> x IS NOT NULL AND NOT isnan(x)"
                 " AND x >= 0 AND x < 1e9)")
    )
    for column in cfg.IDS:
        ok = ok & F.col(column).isNotNull() & (F.col(column) >= 0)
    d = d.withColumn("_ok", F.coalesce(ok, F.lit(False))).persist(StorageLevel.DISK_ONLY)
    total = d.count()
    invalid = d.filter(~F.col("_ok")).count()
    if not total or invalid / total > cfg.MAX_INVALID_SHARE:
        raise ValueError(f"Некорректных строк {invalid} из {total}: больше допустимой доли "
                         f"{cfg.MAX_INVALID_SHARE:.1%}")
    clean = d.filter("_ok").drop("_ok")
    key = [*cfg.KEYS, "dt"]
    n_clean = total - invalid
    duplicates = n_clean - clean.select(*key).distinct().count()
    if duplicates:
        from pyspark.sql import Window
        # Одинаковый ключ в train и eval: оставляем запись из train.
        order = Window.partitionBy(*key).orderBy(F.col("source_split").desc(), "sale_amount")
        clean = (clean.withColumn("_n", F.row_number().over(order))
                 .filter("_n = 1").drop("_n"))
    # Часы дефицита всегда считаем по почасовому массиву; готовый счётчик
    # датасета служит только для сверки.
    clean = clean.withColumn(
        "oos_today",
        F.expr(f"aggregate(slice(hours_stock_status, {cfg.OPEN_HOUR + 1}, "
               f"{len(cfg.OPEN_HOURS)}), 0, (a, x) -> a + int(x))"),
    ).persist(StorageLevel.DISK_ONLY)
    n = clean.count()
    mismatch = clean.filter("oos_today <> stock_hour6_22_cnt").count()
    d.unpersist()

    # Как train и eval датасета соотносятся по времени и рядам.
    by_split = {
        r["source_split"]: {"rows": r["n"], "date_min": str(r["a"]), "date_max": str(r["b"]),
                            "dates": r["days"]}
        for r in clean.groupBy("source_split").agg(
            F.count("*").alias("n"), F.min("dt").alias("a"), F.max("dt").alias("b"),
            F.countDistinct("dt").alias("days")).collect()
    }
    per_pair = clean.groupBy(*cfg.KEYS).agg(
        F.count("*").alias("len"), F.min("dt").alias("a"), F.max("dt").alias("b"),
        F.max(F.when(F.col("source_split") == "train", F.col("dt"))).alias("train_max"),
        F.min(F.when(F.col("source_split") == "eval", F.col("dt"))).alias("eval_min"),
    ).persist()
    s = per_pair.agg(
        F.count("*").alias("pairs"), F.min("len").alias("min"), F.max("len").alias("max"),
        F.avg("len").alias("mean"),
        F.percentile_approx("len", [0.1, 0.5, 0.9], 10_000).alias("q"),
        F.sum((F.datediff("b", "a") + 1 > F.col("len")).cast("int")).alias("gaps"),
        F.sum((F.col("eval_min").isNotNull()).cast("int")).alias("eval_pairs"),
        F.sum((F.col("eval_min") <= F.col("train_max")).cast("int")).alias("overlap_pairs"),
    ).first()
    edges = [0, 30, 60, 90, 180, 365, 540, 730, 10_000]
    hist = {r["b"]: r["n"] for r in per_pair.select(
        F.expr("CASE " + " ".join(f"WHEN len <= {hi} THEN {i}" for i, hi in enumerate(edges[1:]))
               + " END").alias("b")).groupBy("b").agg(F.count("*").alias("n")).collect()}
    per_pair.unpersist()
    train, ev = by_split.get("train"), by_split.get("eval")
    quality = {
        "rows_raw": total, "rows_valid": n, "rows_invalid": invalid,
        "rows_duplicate": duplicates, "stock_counter_mismatch": mismatch,
        "splits": by_split,
        "split_audit": {
            "eval_pairs": s["eval_pairs"] or 0,
            "pairs_eval_not_after_train": s["overlap_pairs"] or 0,
            "calendar_overlap": bool(train and ev and ev["date_min"] <= train["date_max"]),
        },
        "series": {
            "pairs": s["pairs"], "min": s["min"], "p10": s["q"][0], "median": s["q"][1],
            "p90": s["q"][2], "max": s["max"], "mean": round(s["mean"], 1),
            "with_gaps": s["gaps"],
            "histogram": [{"from": lo + 1, "to": hi if hi < 10_000 else None,
                           "pairs": hist.get(i, 0)}
                          for i, (lo, hi) in enumerate(zip(edges, edges[1:]))],
        },
    }
    return clean, quality


# ── Факты ───────────────────────────────────────────────────────────────────
def _write_facts(d, F) -> None:
    base = d.withColumn("month", F.date_format("dt", "yyyyMM").cast("int"))
    hourly = (
        base.select("month", "dt", "city_id", "store_id", "product_id", "first_category_id",
                    F.posexplode(F.arrays_zip("hours_sale", "hours_stock_status"))
                    .alias("hour", "v"))
        .select("month", "dt", F.col("city_id").cast("int"), F.col("store_id").cast("int"),
                F.col("product_id").cast("int"), F.col("first_category_id").cast("int"),
                F.col("hour").cast("short"), F.col("v.hours_sale").cast("float").alias("sales"),
                F.col("v.hours_stock_status").cast("short").alias("oos"))
    )
    daily = base.select(
        "month", "dt", F.col("city_id").cast("int"), F.col("store_id").cast("int"),
        F.col("product_id").cast("int"), F.col("first_category_id").cast("int"),
        F.expr("aggregate(hours_sale, 0D, (a, x) -> a + x)").cast("float").alias("sales"),
        (F.expr("aggregate(hours_stock_status, 0, (a, x) -> a + int(x))") if cfg.TARGET_WINDOW == "cycle"
         else F.col("oos_today")).cast("short").alias("oos_hours"),
        F.coalesce("discount", F.lit(1.0)).cast("float").alias("discount"),
        F.coalesce("activity_flag", F.lit(0)).cast("short").alias("activity"))
    for name, frame in (("hourly", hourly), ("daily", daily)):
        # Раздел «месяц + город»: разбивка по дням дала бы десятки тысяч мелких файлов.
        (frame.repartition("month", "city_id").write.mode("overwrite")
         .partitionBy("month", "city_id").parquet(str(cfg.PROCESSED / name)))


# ── Признаки и метки ────────────────────────────────────────────────────────
def _features(d, F):
    from pyspark.sql import Window

    open_from, n_open = cfg.OPEN_HOUR + 1, len(cfg.OPEN_HOURS)  # 1-based slice
    open_status = f"slice(hours_stock_status, {open_from}, {n_open})"
    open_sales = f"slice(hours_sale, {open_from}, {n_open})"
    cycle_mode = cfg.TARGET_WINDOW == "cycle"
    # X на дату t не должен использовать утро t+1: исторические признаки
    # берём за законченные календарные сутки t, а профиль поворачиваем 06…05.
    past_status = "hours_stock_status" if cycle_mode else open_status
    past_sales = "hours_sale" if cycle_mode else open_sales
    n_hours = len(cfg.forecast_hours())
    d = (
        d.withColumn("sales_today", F.expr(f"aggregate({past_sales}, 0D, (a, x) -> a + x)"))
        .withColumn("oos_today", F.expr(f"aggregate({past_status}, 0, (a, x) -> a + int(x))"))
        .withColumn("_pos", F.expr(f"array_position(transform({past_status}, x -> int(x)), 1)"))
        .withColumn("onset_today", F.expr(f"if(_pos = 0, {n_hours}, _pos - 1)"))
        .withColumn("oos_close_today", F.col("hours_stock_status")[23 if cycle_mode else cfg.CLOSE_HOUR - 1])
        .withColumn("_oos_any", (F.col("oos_today") > 0).cast("double"))
        .withColumn("_avail_sales", F.expr(
            f"aggregate(zip_with({past_sales}, {past_status}, (s, o) -> if(o = 0, s, 0D)),"
            " 0D, (a, x) -> a + x)"))
        .withColumn("_avail_hours", F.lit(n_hours) - F.col("oos_today"))
        .withColumn("_day", F.datediff("dt", F.lit("1970-01-01")))
    )
    for dest, src in {"discount_today": "discount", "activity_today": "activity_flag",
                      "holiday_today": "holiday_flag", "temp_today": "avg_temperature",
                      "rain_today": "precpt", "humidity_today": "avg_humidity",
                      "wind_today": "avg_wind_level"}.items():
        d = d.withColumn(dest, F.col(src).cast("double"))

    # Окна по календарным дням: пропуск даты не сдвигает лаги.
    pair = Window.partitionBy(*cfg.KEYS).orderBy("_day")

    def last(days):
        return pair.rangeBetween(-(days - 1), 0)

    def at(offset):
        return pair.rangeBetween(offset, offset)

    for name, src in (("sales", "sales_today"), ("oos", "oos_today")):
        # Лаги отсчитываются от дня прогноза t+1.
        d = d.withColumn(f"{name}_lag7", F.first(src).over(at(-6)))
        d = d.withColumn(f"{name}_lag14", F.first(src).over(at(-13)))
        for days in (7, 14, 28):
            d = d.withColumn(f"{name}_mean{days}", F.avg(src).over(last(days)))
    d = d.withColumn("sales_std28", F.stddev_pop("sales_today").over(last(28)))
    for days in (14, 28):
        d = d.withColumn(f"oos_rate{days}", F.avg("_oos_any").over(last(days)))
    d = d.withColumn("onset_mean28", F.avg("onset_today").over(last(28)))
    for days in (7, 28):
        hours = F.sum("_avail_hours").over(last(days))
        d = d.withColumn(f"available_rate{days}",
                         F.when(hours > 0, F.sum("_avail_sales").over(last(days)) / hours))
    d = d.withColumn("history_days", F.count("dt").over(last(28)))

    # Профиль спроса: среднее только по часам, когда товар был на полке.
    profile = [
        F.coalesce(
            F.avg(F.when(F.col("hours_stock_status")[h] == 0, F.col("hours_sale")[h]))
            .over(last(14)),
            F.avg(F.when(F.col("hours_stock_status")[h] == 0, F.col("hours_sale")[h])).over(last(28)) if cycle_mode else F.lit(None).cast("double"),
            F.col("available_rate28"), F.lit(0.0))
        for h in cfg.forecast_hours()
    ]
    d = d.withColumn("profile", F.array(*profile))
    d = (d.withColumn("profile_mean", F.expr(f"aggregate(profile, 0D, (a, x) -> a + x) / {n_hours}"))
         .withColumn("profile_peak", F.array_max("profile")))
    for name, column in (("store", "store_id"), ("product", "product_id"), ("city", "city_id")):
        d = d.withColumn(f"{name}_oos_today",
                         F.avg("oos_today").over(Window.partitionBy(column, "dt")))

    # Календарь дня прогноза.
    angle = 2 * math.pi * F.dayofyear("target_date") / 365.25
    d = (d.withColumn("target_date", F.date_add("dt", 1))
         .withColumn("next_dow", F.weekday("target_date") + 1)
         .withColumn("next_weekend", (F.col("next_dow") >= 6).cast("int"))
         .withColumn("next_month", F.month("target_date"))
         .withColumn("next_doy_sin", F.sin(angle)).withColumn("next_doy_cos", F.cos(angle)))

    # Метка: 06:00–23:59 дня t+1 и 00:00–05:59 дня t+2. Если хотя бы один
    # день отсутствует, метки нет — иначе остались бы только видимые дефициты.
    d = (d.withColumn("_s1", F.first("hours_stock_status").over(at(1)))
         .withColumn("_s2", F.first("hours_stock_status").over(at(2)))
         .withColumn("_sale1", F.first("hours_sale").over(at(1)))
         .withColumn("_sale2", F.first("hours_sale").over(at(2))))
    d = (d.withColumn("_cycle", F.expr(
            f"concat(slice(_s1, {open_from}, {24 - cfg.OPEN_HOUR}), slice(_s2, 1, {cfg.REPLENISH_HOUR}))"))
         .withColumn("_open_target", F.expr(f"slice(_s1, {open_from}, {n_open})"))
         .withColumn("target_cycle_any", F.expr("int(exists(_cycle, x -> x = 1))"))
         .withColumn("target_open_any", F.expr("int(exists(_open_target, x -> x = 1))")))
    window = "_cycle" if cycle_mode else "_open_target"
    target_sales = (f"concat(slice(_sale1, {open_from}, {24 - cfg.OPEN_HOUR}), slice(_sale2, 1, {cfg.REPLENISH_HOUR}))"
                    if cycle_mode else f"slice(_sale1, {open_from}, {n_open})")
    d = (d.withColumn("target_status", F.col(window))
         .withColumn("target_hour_sales", F.expr(target_sales))
         .withColumn("target_hours", F.expr("aggregate(target_status, 0, (a, x) -> a + int(x))"))
         .withColumn("target_any", F.col("target_cycle_any" if cycle_mode else "target_open_any"))
         .withColumn("target_onset", F.expr(
             f"nullif(array_position(transform({window}, x -> int(x)), 1), 0) - 1")))
    # Последний день, данные которого нужны для метки.
    d = d.withColumn("label_end", F.date_add("dt", 2 if cfg.TARGET_WINDOW == "cycle" else 1))

    numeric = [F.col(c).cast("float").alias(c) for c in cfg.NUMERIC]
    ids = [F.col(c).cast("int").alias(c) for c in cfg.IDS]
    return d.select(
        F.date_format("dt", "yyyyMM").cast("int").alias("month"), "dt", "target_date",
        "label_end", *ids, *numeric, F.col("profile").cast("array<float>").alias("profile"),
        F.col("hours_stock_status").cast("array<int>").alias("observed_status"),
        F.col("hours_sale").cast("array<float>").alias("observed_sales"),
        "target_any", "target_cycle_any", "target_open_any",
        F.col("target_onset").cast("int").alias("target_onset"),
        F.col("target_hours").cast("int").alias("target_hours"),
        F.col("target_status").cast("array<int>").alias("target_status"),
        F.col("target_hour_sales").cast("array<float>").alias("target_hour_sales"),
    )


# ── Агрегаты для интерфейса ─────────────────────────────────────────────────
def _eda(spark, daily, features, F) -> dict:
    # Дневные агрегаты EDA используют то же 24-часовое окно, что и история.
    if cfg.TARGET_WINDOW == "cycle":
        daily = daily.withColumn("oos_today", F.expr("aggregate(hours_stock_status, 0, (a, x) -> a + int(x))"))
    hourly = spark.read.parquet(str(cfg.PROCESSED / "hourly"))
    curve = hourly.groupBy("hour").agg(
        F.avg("oos").alias("rate"),
        F.avg(F.when(F.col("oos") == 0, F.col("sales"))).alias("sales")).orderBy("hour").collect()
    city = hourly.groupBy("city_id", "hour").agg(F.avg("oos").alias("rate")).collect()
    cities: dict[int, list] = {}
    for r in city:
        cities.setdefault(int(r["city_id"]), [0.0] * 24)[int(r["hour"])] = round(r["rate"], 5)
    monthly = daily.groupBy(F.date_format("dt", "yyyy-MM").alias("month")).agg(
        F.avg((F.col("oos_today") > 0).cast("double")).alias("oos_rate"),
        F.avg("oos_today").alias("oos_hours"), F.avg("sale_amount").alias("sales"),
        F.countDistinct(*cfg.KEYS).alias("pairs")).orderBy("month").collect()
    weekday = daily.groupBy((F.weekday("dt") + 1).alias("dow")).agg(
        F.avg((F.col("oos_today") > 0).cast("double")).alias("oos_rate"),
        F.avg("sale_amount").alias("sales")).orderBy("dow").collect()
    category = daily.groupBy("first_category_id").agg(
        F.avg((F.col("oos_today") > 0).cast("double")).alias("oos_rate"),
        F.count("*").alias("rows")).orderBy(F.desc("rows")).collect()

    # Дата расчёта: последний день, где есть хотя бы половина обычного числа пар.
    days = [(str(r["dt"]), r["n"]) for r in
            daily.groupBy("dt").agg(F.count("*").alias("n")).orderBy("dt").collect()]
    recent = sorted(n for _, n in days[-60:])
    typical = recent[len(recent) // 2]
    asof = next(day for day, n in reversed(days) if n >= typical / 2)
    scope = daily.agg(
        F.min("dt").alias("a"), F.max("dt").alias("b"), F.countDistinct("store_id").alias("s"),
        F.countDistinct("product_id").alias("p"), F.countDistinct("city_id").alias("c")).first()
    prevalence = features.agg(F.avg("target_cycle_any").alias("c"),
                              F.avg("target_open_any").alias("o")).first()

    def rows(items, digits=5):
        return [{k: round(v, digits) if isinstance(v, float) else v
                 for k, v in r.asDict().items()} for r in items]

    return {
        "hour_curve": rows(curve),
        "city_hours": [{"city_id": k, "rates": v} for k, v in sorted(cities.items())],
        "monthly": rows(monthly), "weekday": rows(weekday), "categories": rows(category),
        "scope": {
            "date_min": str(scope["a"]), "date_max": str(scope["b"]), "asof": asof,
            "pairs_last_day": days[-1][1], "pairs_typical_day": typical,
            "stores": scope["s"], "products": scope["p"], "cities": scope["c"],
            "prevalence": {"cycle": prevalence["c"], "open": prevalence["o"]},
        },
    }





CHECKED = ["cost_per_1000", "sensitivity", "precision", "specificity", "f1",
           "brier_score", "roc_auc", "average_precision"]
TOLERANCE = 1e-9


def verify() -> dict:
    report = read_json(cfg.ART / "report.json")
    query = (Path(__file__).with_name("metrics.sql")).read_text(encoding="utf-8")
    started = time.perf_counter()
    spark = build_session("Fresh Stockout Radar · сверка метрик")
    try:
        scored = spark.read.parquet(str(cfg.PROCESSED / "scored_test.parquet"))
        run_ids = [r[0] for r in scored.select("run_id").distinct().collect()]
        if run_ids != [report["run_id"]]:
            raise RuntimeError(f"Прогнозы из расчёта {run_ids}, отчёт — {report['run_id']}")
        scored.createOrReplaceTempView("scored")
        sql = query.format(cost_fp=report["cost"]["fp"], cost_fn=report["cost"]["fn"])
        rows = [r.asDict() for r in spark.sql(sql).collect()]
        cluster = describe(spark)
    finally:
        spark.stop()

    expected = {m["key"]: m["metrics"] for m in report["models"]}
    if {r["model"] for r in rows} != set(expected):
        raise RuntimeError("Набор моделей в прогнозах и в отчёте различается")
    worst = 0.0
    for row in rows:
        for metric in CHECKED:
            ours, theirs = row[metric], expected[row["model"]][metric]
            row[metric] = ours = None if ours is None else float(ours)
            if (ours is None) != (theirs is None):
                worst = math.inf
            elif ours is not None:
                worst = max(worst, abs(ours - theirs))
    if worst > TOLERANCE:
        raise RuntimeError(f"Метрики Spark и отчёта расходятся на {worst:.2e}")
    result = {"run_id": report["run_id"], "rows": rows, "max_difference": worst,
              "tolerance": TOLERANCE, "sql": query.strip(), "cluster": cluster,
              "seconds": round(time.perf_counter() - started, 1)}
    atomic_json(cfg.ART / "spark_metrics.json", result)
    return result
