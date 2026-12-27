"""Metrics shared by training, report/CSV, notebooks and ClickHouse.
No ML-library dependency here: the lightweight DB and API layers can use it.
"""
from __future__ import annotations

import csv
import math
import os
import tempfile
from pathlib import Path

# Order matches the frontend comparison exactly. 35 Test, 1 Selection, 3 resources.
TABLE_COLUMNS = (
    "cost_per_1000", "sensitivity", "precision", "average_precision",
    "specificity", "npv", "mcc", "brier_score", "brier_skill_score",
    "f05", "f2", "f05_neg", "f2_neg", "roc_auc", "f1", "ece",
    "validation_cost", "accuracy", "balanced_accuracy", "fpr", "fnr",
    "fdr", "forate", "f1_neg", "macro_f1", "gmean", "kappa", "youden_j",
    "log_loss", "alert_share", "prevalence", "tp", "tn", "fp", "fn", "n",
    "inference_ms_per_1000", "train_seconds", "size_bytes",
)
RESOURCES = ("inference_ms_per_1000", "train_seconds", "size_bytes")
TEST_COLUMNS = tuple(k for k in TABLE_COLUMNS if k not in (*RESOURCES, "validation_cost"))


def divide(a, b):
    return float(a / b) if b > 0 else None


def confusion_extras(c: dict) -> dict:
    """Derive 11 indicators from the same confusion matrix, null if undefined."""
    tp, tn, fp, fn = (int(c[k]) for k in ("tp", "tn", "fp", "fn"))
    if min(tp, tn, fp, fn) < 0:
        raise ValueError("Negative confusion count")
    n = tp + tn + fp + fn
    tpr, tnr = divide(tp, tp + fn), divide(tn, tn + fp)
    f1pos, f1neg = divide(2*tp, 2*tp+fp+fn), divide(2*tn, 2*tn+fn+fp)
    chance = ((tp+fp)*(tp+fn)+(tn+fn)*(tn+fp))/n**2 if n else 1
    both = tpr is not None and tnr is not None
    return {
        "balanced_accuracy": (tpr+tnr)/2 if both else None,
        "fpr": divide(fp, fp+tn), "fnr": divide(fn, fn+tp),
        "fdr": divide(fp, fp+tp), "forate": divide(fn, fn+tn),
        "f1_neg": f1neg,
        "macro_f1": (f1pos+f1neg)/2 if f1pos is not None and f1neg is not None else None,
        "gmean": math.sqrt(tpr*tnr) if both else None,
        "kappa": ((tp+tn)/n-chance)/(1-chance) if n and chance != 1 else None,
        "youden_j": tpr+tnr-1 if both else None,
        "prevalence": divide(tp+fn, n),
    }


def full_split(metrics: dict) -> dict:
    """Also support pre-expansion reports. Do not invent missing observations."""
    metrics = dict(metrics)
    if all(metrics.get(k) is not None for k in ("tp", "tn", "fp", "fn")):
        for key, value in confusion_extras(metrics).items():
            metrics.setdefault(key, value)
    return {k: metrics.get(k) for k in TEST_COLUMNS}


def comparison_row(row: dict) -> dict:
    """39 numeric columns; validation_cost is explicitly from Selection."""
    test = full_split(row["metrics"])
    test["validation_cost"] = (row.get("validation") or {}).get("cost_per_1000")
    test.update({key: row.get(key) for key in RESOURCES})
    return {key: test[key] for key in TABLE_COLUMNS}


def write_full_csv(report: dict, path: Path) -> Path:
    """Atomic CSV (UTF-8 BOM). Store raw numeric values, not rounded UI values."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=["model_key", "model_name", "kind", "champion", *TABLE_COLUMNS])
            writer.writeheader()
            for row in report["models"]:
                writer.writerow({"model_key": row["key"], "model_name": row["name"],
                                 "kind": row["kind"], "champion": row["champion"], **comparison_row(row)})
        os.chmod(temp, 0o644)
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)
    return path


def clickhouse_rows(report: dict) -> list:
    """Long-format observations: 35 Test + 35 Validation + 3 resources per model.
    The probability inference time and the model size do not belong to Test.
    """
    from datetime import date
    prefix = [report["run_id"], report["dataset"], report["revision"], report["source"],
              date.fromisoformat(report["holdout"]["origin"]),
              date.fromisoformat(report["holdout"]["last"]), report["target_window"]]
    cost = report["cost"]
    rows = []
    for model in report["models"]:
        meta = prefix + [model["key"], model["name"], model["kind"], int(model["champion"])]
        groups = (
            ("test", full_split(model["metrics"])),
            ("selection", full_split(model.get("validation") or {})),
            ("resource", {key: model.get(key) for key in RESOURCES}),
        )
        for split, values in groups:
            for key, value in values.items():
                if value is not None:
                    value = float(value)
                    if not math.isfinite(value):
                        raise ValueError(f"Nonfinite metric: {model['key']}/{split}/{key}")
                rows.append([*meta, split, key, value, float(cost["threshold"]),
                             float(cost["fp"]), float(cost["fn"])])
    return rows
