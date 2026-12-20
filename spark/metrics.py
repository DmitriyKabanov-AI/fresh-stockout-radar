"""Spark SQL: независимый пересчёт таблицы моделей и сверка с отчётом."""
from __future__ import annotations

import math
import time
from pathlib import Path

from scripts import config as cfg
from scripts.storage import atomic_json, read_json

from .session import build_session, describe

CHECKED = ["cost_per_1000", "sensitivity", "precision", "specificity", "f1",
           "brier_score", "roc_auc", "average_precision"]
TOLERANCE = 1e-9


def run() -> dict:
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
