"""Spark: проверка FreshRetailNet-LT, почасовые факты, признаки и метки.

Момент прогноза — конец дня t. Признаки используют только дни ≤ t.
Метка описывает цикл пополнения дня t+1: с 06:00 (t+1) до 06:00 (t+2).
В Python возвращаются только агрегаты.
"""
from __future__ import annotations

import logging
import math
import time

from scripts import config as cfg
from scripts.storage import atomic_json, check_manifest, raw_files

from .session import build_session, describe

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


def run(mode: str = "real") -> dict:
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
            "target_window": cfg.TARGET_WINDOW, "hourly_rows": hourly_rows,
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
        F.col("oos_today").cast("short").alias("oos_hours"),
        F.coalesce("discount", F.lit(1.0)).cast("float").alias("discount"),
        F.coalesce("activity_flag", F.lit(0)).cast("short").alias("activity"))
    for name, frame in (("hourly", hourly), ("daily", daily)):
        # Раздел «месяц + город»: разбивка по дням дала бы десятки тысяч мелких файлов.
        (frame.repartition("month", "city_id").write.mode("overwrite")
         .partitionBy("month", "city_id").parquet(str(cfg.PROCESSED / name)))


# ── Признаки и метки ────────────────────────────────────────────────────────
def _features(d, F):
    from pyspark.sql import Window

    open_from, n_open = cfg.OPEN_HOUR + 1, len(cfg.OPEN_HOURS)  # slice() считает с 1
    open_status = f"slice(hours_stock_status, {open_from}, {n_open})"
    open_sales = f"slice(hours_sale, {open_from}, {n_open})"
    d = (
        d.withColumn("sales_today", F.expr(f"aggregate({open_sales}, 0D, (a, x) -> a + x)"))
        .withColumn("_pos", F.expr(f"array_position(transform({open_status}, x -> int(x)), 1)"))
        .withColumn("onset_today", F.expr(f"if(_pos = 0, {n_open}, _pos - 1)"))
        .withColumn("oos_close_today", F.col("hours_stock_status")[cfg.CLOSE_HOUR - 1])
        .withColumn("_oos_any", (F.col("oos_today") > 0).cast("double"))
        .withColumn("_avail_sales", F.expr(
            f"aggregate(zip_with({open_sales}, {open_status}, (s, o) -> if(o = 0, s, 0D)),"
            " 0D, (a, x) -> a + x)"))
        .withColumn("_avail_hours", F.lit(n_open) - F.col("oos_today"))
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
            F.col("available_rate28"), F.lit(0.0))
        for h in cfg.OPEN_HOURS
    ]
    d = d.withColumn("profile", F.array(*profile))
    d = (d.withColumn("profile_mean", F.expr(f"aggregate(profile, 0D, (a, x) -> a + x) / {n_open}"))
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
         .withColumn("target_hour_sales", F.first(F.expr(open_sales)).over(at(1)))
         .withColumn("target_hours", F.first("oos_today").over(at(1))))
    d = (d.withColumn("_cycle", F.expr(
            f"concat(slice(_s1, {open_from}, {24 - cfg.OPEN_HOUR}), slice(_s2, 1, {cfg.REPLENISH_HOUR}))"))
         .withColumn("target_status", F.expr(f"slice(_s1, {open_from}, {n_open})"))
         .withColumn("target_cycle_any", F.expr("int(exists(_cycle, x -> x = 1))"))
         .withColumn("target_open_any", F.expr("int(target_hours > 0)")))
    window = "_cycle" if cfg.TARGET_WINDOW == "cycle" else "target_status"
    d = (d.withColumn("target_any", F.col(
            "target_cycle_any" if cfg.TARGET_WINDOW == "cycle" else "target_open_any"))
         .withColumn("target_onset", F.expr(
             f"nullif(array_position(transform({window}, x -> int(x)), 1), 0) - 1")))
    # Последний день, данные которого нужны для метки.
    d = d.withColumn("label_end", F.date_add("dt", 2 if cfg.TARGET_WINDOW == "cycle" else 1))

    numeric = [F.col(c).cast("float").alias(c) for c in cfg.NUMERIC]
    ids = [F.col(c).cast("int").alias(c) for c in cfg.IDS]
    return d.select(
        F.date_format("dt", "yyyyMM").cast("int").alias("month"), "dt", "target_date",
        "label_end", *ids, *numeric, F.col("profile").cast("array<float>").alias("profile"),
        "target_any", "target_cycle_any", "target_open_any",
        F.col("target_onset").cast("int").alias("target_onset"),
        F.col("target_hours").cast("int").alias("target_hours"),
        F.col("target_status").cast("array<int>").alias("target_status"),
        F.col("target_hour_sales").cast("array<float>").alias("target_hour_sales"),
    )


# ── Агрегаты для интерфейса ─────────────────────────────────────────────────
def _eda(spark, daily, features, F) -> dict:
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
