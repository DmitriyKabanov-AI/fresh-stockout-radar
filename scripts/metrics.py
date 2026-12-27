"""Единый расчёт ML-метрик, CSV и ClickHouse. ML-зависимости загружаются только внутри вычислений."""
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


def write_forecast_csv(report: dict, path: Path) -> Path:
    """Отдельная выгрузка Forecast. Каталог run_id ещё не опубликован."""
    h = report["holdout"]
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["model_key", "model_name", "refit", "first", "last", *TEST_COLUMNS])
        writer.writeheader()
        for row in report["models"]:
            writer.writerow({"model_key": row["key"], "model_name": row["name"], "refit": row["champion"],
                             "first": h["first"], "last": h["last"], **full_split(row["forecast_metrics"])})
    return path


def clickhouse_rows(report: dict) -> list:
    """Long-format observations: Test, Selection, resources and, for new runs, Forecast.
    The probability inference time and the model size do not belong to Test.
    """
    from datetime import date, timedelta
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
        if "forecast_metrics" in model:
            groups += (("forecast", full_split(model["forecast_metrics"])),)
        for split, values in groups:
            dates = meta.copy()
            if "refit" in report["holdout"] and split != "forecast":
                block = (report["holdout"]["calibration_parts"]["selection"]
                         if split == "selection" else report["splits"]["test"])
                dates[4] = date.fromisoformat(block["start"]) - timedelta(days=1)
                dates[5] = date.fromisoformat(block["end"])
            for key, value in values.items():
                if value is not None:
                    value = float(value)
                    if not math.isfinite(value):
                        raise ValueError(f"Nonfinite metric: {model['key']}/{split}/{key}")
                rows.append([*dates, split, key, value, float(cost["threshold"]),
                             float(cost["fp"]), float(cost["fn"])])
    return rows

# ── Метрики и контроль качества ───────────────────────────────────────────
def ratio(a: float, b: float) -> float | None:
    """Доля или None, если знаменатель пуст: ноль здесь вводил бы в заблуждение."""
    return float(a / b) if b else None


def cost_threshold(fp_cost: float, fn_cost: float) -> float:
    """Порог, минимизирующий ожидаемую цену при откалиброванной вероятности."""
    if fp_cost < 0 or fn_cost < 0 or fp_cost + fn_cost <= 0:
        raise ValueError("Некорректная цена ошибок")
    return fp_cost / (fp_cost + fn_cost)


def confusion(y, p, t: float) -> dict[str, int]:
    from sklearn import metrics as m
    tn, fp, fn, tp = m.confusion_matrix(y, p >= t, labels=[0, 1]).ravel()
    return {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)}


def reliability(y, p, bins: int = 10) -> list[dict]:
    import numpy as np
    index = np.minimum((p * bins).astype(int), bins - 1)
    return [{"prob": float(p[index == i].mean()), "actual": float(y[index == i].mean()),
             "n": int((index == i).sum())} for i in range(bins) if (index == i).any()]


def classification(y, p, t: float, prior: float, fp_cost: float, fn_cost: float) -> dict:
    import numpy as np
    from sklearn import metrics as m
    y, p = np.asarray(y, int), np.asarray(p, float)
    c = confusion(y, p, t)
    tn, fp, fn, tp = c["tn"], c["fp"], c["fn"], c["tp"]
    flagged = p >= t
    brier = float(np.mean((p - y) ** 2))
    reference = float(np.mean((prior - y) ** 2))
    bins = reliability(y, p)
    two_classes = 0 < y.sum() < len(y)
    return {
        "cost_per_1000": (fp * fp_cost + fn * fn_cost) * 1000 / len(y),
        "sensitivity": ratio(tp, tp + fn), "precision": ratio(tp, tp + fp),
        "specificity": ratio(tn, tn + fp), "npv": ratio(tn, tn + fn),
        "accuracy": (tp + tn) / len(y),
        "f1": float(m.f1_score(y, flagged, zero_division=0)),
        "f05": float(m.fbeta_score(y, flagged, beta=0.5, zero_division=0)),
        "f2": float(m.fbeta_score(y, flagged, beta=2, zero_division=0)),
        "f05_neg": float(m.fbeta_score(y, flagged, beta=0.5, pos_label=0, zero_division=0)),
        "f2_neg": float(m.fbeta_score(y, flagged, beta=2, pos_label=0, zero_division=0)),
        "mcc": float(m.matthews_corrcoef(y, flagged)),
        "roc_auc": float(m.roc_auc_score(y, p)) if two_classes else None,
        "average_precision": float(m.average_precision_score(y, p)) if two_classes else None,
        "brier_score": brier,
        "brier_skill_score": 1 - brier / reference if reference else None,
        "log_loss": float(m.log_loss(y, np.clip(p, 1e-9, 1 - 1e-9), labels=[0, 1])),
        "ece": sum(abs(b["prob"] - b["actual"]) * b["n"] for b in bins) / len(y),
        "alert_share": float(flagged.mean()), "n": len(y), **c, **confusion_extras(c),
    }


def curves(y, p, points: int = 120) -> dict:
    """ROC и PR, прореженные для графика."""
    import numpy as np
    from sklearn import metrics as m
    fpr, tpr, _ = m.roc_curve(y, p)
    precision, recall, _ = m.precision_recall_curve(y, p)

    def thin(x, z):
        ix = np.unique(np.linspace(0, len(x) - 1, min(points, len(x))).astype(int))
        return [[round(float(x[i]), 5), round(float(z[i]), 5)] for i in ix]

    return {"roc": thin(fpr, tpr), "pr": thin(recall[::-1], precision[::-1]),
            "calibration": reliability(np.asarray(y), np.asarray(p))}


def regression(y, p) -> dict:
    import numpy as np
    if len(y) == 0:
        return {"mae": None, "rmse": None, "bias": None, "wape": None, "n": 0}
    y, p = np.asarray(y, float), np.asarray(p, float)
    error = p - y
    total = np.abs(y).sum()
    return {"mae": float(np.abs(error).mean()), "rmse": float(np.sqrt(np.mean(error**2))),
            "bias": float(error.mean()),
            "wape": float(np.abs(error).sum() / total) if total else None, "n": len(y)}


def sweep(y, p) -> list[dict]:
    import numpy as np
    return [{"threshold": round(float(t), 2), **confusion(y, p, t)}
            for t in np.linspace(0, 1, 101)]


def psi(reference, current) -> float | None:
    """Population Stability Index по децилям эталона."""
    import numpy as np
    ref, cur = (np.asarray(v, float) for v in (reference, current))
    ref, cur = ref[np.isfinite(ref)], cur[np.isfinite(cur)]
    if len(ref) < 10 or not len(cur):
        return None
    edges = np.unique(np.quantile(ref, np.linspace(0, 1, 11)))[1:-1]
    edges = np.r_[-np.inf, edges, np.inf]
    a = np.maximum(np.histogram(ref, edges)[0] / len(ref), 1e-4)
    b = np.maximum(np.histogram(cur, edges)[0] / len(cur), 1e-4)
    return float(np.sum((b - a) * np.log(b / a)))
