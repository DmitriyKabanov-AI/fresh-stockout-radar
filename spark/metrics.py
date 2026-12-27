"""Spark SQL: независимый пересчёт всех 35 тестовых метрик."""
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
            raise RuntimeError(f"{key}: недопустимые метки/вероятности или порог в scored_test")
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


def run() -> dict:
    from .pipeline import build_session, describe, spark_progress

    report = read_json(cfg.ART / "report.json")
    query, rendered = render_sql(report)
    started = time.perf_counter()
    spark = build_session("Fresh Stockout Radar · сверка метрик")
    monitor = spark_progress(spark)
    monitor.start()
    try:
        log.info("Spark verify: чтение scored_test и сверка run_id")
        scored = spark.read.parquet(str(cfg.PROCESSED / "scored_test.parquet"))
        run_ids = [r[0] for r in scored.select("run_id").distinct().collect()]
        if run_ids != [report["run_id"]]:
            raise RuntimeError(f"Прогнозы из расчёта {run_ids}, отчёт — {report['run_id']}. Повторите обучение.")
        scored.createOrReplaceTempView("scored")
        log.info("Spark verify: расчёт %d Test-метрик для %d моделей", len(CHECKED), len(report["models"]))
        rows = [r.asDict() for r in spark.sql(rendered).collect()]
        cluster = describe(spark)
    finally:
        monitor.stop()
        spark.stop()
    worst, checked, unavailable = compare_rows(rows, report)
    result = {"run_id": report["run_id"], "rows": rows, "max_difference": worst,
              "tolerance": TOLERANCE, "relative_tolerance": REL_TOLERANCE,
              "checked_metrics": checked, "unavailable_report_metrics": unavailable,
              "sql": query.strip(), "cluster": cluster,
              "seconds": round(time.perf_counter() - started, 1)}
    atomic_json(cfg.ART / "spark_metrics.json", result)
    log.info("Spark verify: %s проверяемых метрик, %s с отсутствующим эталоном", len(checked), len(unavailable))
    return result
