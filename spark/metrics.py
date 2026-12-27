"""Spark SQL: независимый пересчёт всех 35 метрик отдельно для ML Test и прогноза."""
from __future__ import annotations

import logging
import math
import time
from pathlib import Path

from scripts import storage as cfg
from scripts.storage import atomic_json, read_json
from scripts.metrics import TEST_COLUMNS, full_split

log = logging.getLogger("radar.spark")
CHECKED = list(TEST_COLUMNS)
TOLERANCE = 1e-8
REL_TOLERANCE = 1e-10
COUNTS = {"n", "tp", "tn", "fp", "fn"}


def render_sql(report):
    sql = Path(__file__).with_name("metrics.sql").read_text(encoding="utf-8")
    params = {name: float(value) for name, value in {
        "cost_fp": report["cost"]["fp"], "cost_fn": report["cost"]["fn"],
        "threshold": report["cost"]["threshold"], "prior": report["prior"],
    }.items()}
    if not all(math.isfinite(x) for x in params.values()):
        raise ValueError("Nonfinite SQL parameters")
    return sql, sql.format(**params)


def compare_rows(rows, report):
    original = {m["key"]: m["metrics"] for m in report["models"]}
    expected = {key: full_split(value) for key, value in original.items()}
    if len(rows) != len(expected) or {r["model"] for r in rows} != set(expected):
        raise RuntimeError("Набор моделей в прогнозах и в отчёте различается")
    worst, checked, unavailable, differences = 0.0, set(), set(), []
    for row in rows:
        key = row["model"]
        if row.pop("invalid", 0):
            raise RuntimeError(f"{key}: недопустимые метки/вероятности или порог в прогнозах")
        for metric in CHECKED:
            ours = row[metric]
            theirs = expected[key][metric]
            row[metric] = ours = None if ours is None else int(ours) if metric in COUNTS else float(ours)
            # Old (pre-expansion) reports can still be checked where metrics actually exist.
            if metric not in original[key] and theirs is None:
                # A calculated undefined value is legitimately None; only mark as unavailable
                # if Spark has a defined observation which the old report did not store.
                if ours is not None:
                    unavailable.add(metric)
                    continue
            checked.add(metric)
            if (ours is None) != (theirs is None):
                differences.append(f"{key}/{metric}: Spark={ours}, report={theirs}")
            elif ours is not None:
                gap = abs(ours - theirs)
                worst = max(worst, gap)
                if (metric in COUNTS and ours != theirs) or not math.isclose(ours, theirs, abs_tol=TOLERANCE, rel_tol=REL_TOLERANCE):
                    differences.append(f"{key}/{metric}: Spark={ours}, report={theirs}")
    if differences:
        raise RuntimeError("Spark SQL и отчёт различаются: " + "; ".join(differences[:12]))
    return worst, sorted(checked - unavailable), sorted(unavailable)


def _verify_split(spark, path, report, *, forecast=False):
    from pyspark.sql import functions as F

    name = "Forecast" if forecast else "ML Test"
    holdout = report.get("holdout") or {}
    frame = spark.read.parquet(str(path))
    run_ids = [r[0] for r in frame.select("run_id").distinct().collect()]
    if run_ids != [report["run_id"]]:
        raise RuntimeError(f"{name}: прогнозы из расчёта {run_ids}, отчёт — {report['run_id']}. Повторите обучение.")
    if holdout.get("refit"):
        test = report["splits"]["test"]
        start, end = (holdout["first"], holdout["last"]) if forecast else (test["start"], test["end"])
        dt, target, horizon = F.to_date("dt"), F.to_date("target_date"), F.col("horizon")
        valid = (target.between(start, end) & horizon.between(1, holdout["days"])
                 & (F.datediff(target, dt) == horizon))
        if forecast:
            valid = valid & (dt == F.lit(holdout["origin"]).cast("date"))
        else:
            valid = valid & F.col("y").isNotNull() & (target <= F.lit(holdout["origin"]).cast("date"))
        counts = frame.groupBy("model").agg(F.count("*").alias("total"), F.count("y").alias("known"),
                                            F.sum(F.when(valid, 0).otherwise(1)).alias("invalid")).collect()
        planned = holdout["planned"] if forecast else test["rows"]
        marked = holdout["evaluated"] if forecast else test["rows"]
        if any(c.invalid or c.total != planned or c.known != marked for c in counts):
            raise RuntimeError(f"{name}: неверные даты, горизонты или количество строк в {path.name}")
    if forecast:
        frame = frame.where(F.col("y").isNotNull())
        report = {**report, "prior": holdout["prior"],
                  "models": [{"key": m["key"], "metrics": m["forecast_metrics"]} for m in report["models"]]}
    frame.select("model", "y", "p", "threshold").createOrReplaceTempView("scored")
    log.info("Spark verify: %s, %d метрик для %d моделей", name, len(CHECKED), len(report["models"]))
    _, rendered = render_sql(report)
    rows = [r.asDict() for r in spark.sql(rendered).collect()]
    worst, checked, unavailable = compare_rows(rows, report)
    log.info("Spark verify: %s, проверено %s, без эталона %s, расхождение %.1e",
             name, len(checked), len(unavailable), worst)
    return {"rows": rows, "max_difference": worst, "checked_metrics": checked,
            "unavailable_report_metrics": unavailable}


def run() -> dict:
    from .pipeline import build_session, describe, spark_progress

    report = read_json(cfg.ART / "report.json")
    query, _ = render_sql(report)
    started = time.perf_counter()
    spark = build_session("Fresh Stockout Radar · сверка метрик")
    monitor = spark_progress(spark)
    monitor.start()
    try:
        # Keep the existing top-level Test result for old clients.
        result = _verify_split(spark, cfg.PROCESSED / "scored_test.parquet", report)
        if (report.get("holdout") or {}).get("refit"):
            monthly = cfg.ART / report["run_id"] / "month_forecasts.parquet"
            result["forecast"] = _verify_split(spark, monthly, report, forecast=True)
        cluster = describe(spark)
    finally:
        monitor.stop()
        spark.stop()
    result.update(run_id=report["run_id"], tolerance=TOLERANCE, relative_tolerance=REL_TOLERANCE,
                  sql=query.strip(), cluster=cluster, seconds=round(time.perf_counter() - started, 1))
    atomic_json(cfg.ART / "spark_metrics.json", result)
    return result
