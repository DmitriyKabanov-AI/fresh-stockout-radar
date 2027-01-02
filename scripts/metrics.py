"""Единый расчёт ML-метрик, CSV и ClickHouse. ML-зависимости загружаются только внутри вычислений."""
from __future__ import annotations

import csv
import math
import os
import tempfile
from pathlib import Path

# Keep the independent Spark SQL check limited to the classification outputs.
BASE_COLUMNS = (
    "cost_per_1000", "sensitivity", "precision", "average_precision",
    "specificity", "npv", "mcc", "brier_score", "brier_skill_score",
    "f05", "f2", "f05_neg", "f2_neg", "roc_auc", "f1", "ece",
    "validation_cost", "accuracy", "balanced_accuracy", "fpr", "fnr",
    "fdr", "forate", "f1_neg", "macro_f1", "gmean", "kappa", "youden_j",
    "log_loss", "alert_share", "prevalence", "tp", "tn", "fp", "fn", "n",
    "inference_ms_per_1000", "train_seconds", "size_bytes",
)
RESOURCES = ("inference_ms_per_1000", "train_seconds", "size_bytes")
TEST_COLUMNS = tuple(k for k in BASE_COLUMNS if k not in (*RESOURCES, "validation_cost"))
DAILY_COLUMNS = (
    "forecast_mae", "forecast_rmse", "forecast_wape", "forecast_bias", "forecast_smape",
    "forecast_r2", "forecast_days", "forecast_mae_1_7", "forecast_mae_8_14", "forecast_mae_15_30",
)
REGRESSION_COLUMNS = (
    "duration_mae", "duration_rmse", "duration_wape", "duration_bias",
    "onset_mae", "onset_within_1h", "demand_mae", "demand_rmse", "demand_wape", "demand_bias",
)
TABLE_COLUMNS = (*BASE_COLUMNS[:5], *DAILY_COLUMNS, *REGRESSION_COLUMNS, *BASE_COLUMNS[5:])
UNDEFINED = "н/о"
MISSING = "нет данных"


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
    """59 показателей. Классификация ML Test отделена от регрессии и последнего месяца."""
    test = full_split(row["metrics"])
    test["validation_cost"] = (row.get("validation") or {}).get("cost_per_1000")
    test.update({key: row.get(key) for key in RESOURCES})
    numeric = row.get("numeric", {})
    test.update({key: numeric.get(key) for key in (*DAILY_COLUMNS, *REGRESSION_COLUMNS)})
    return {key: test[key] for key in TABLE_COLUMNS}


def daily_errors(days):
    """Count errors for the exact store/product pairs with a known outcome."""
    matched = [(d["horizon"], float(d["actual"]), float(d["matched_expected"])) for d in days
               if d["n"] > 0 and d["actual"] is not None and d["matched_expected"] is not None]
    count = len(matched)
    if not count:
        return {**dict.fromkeys(DAILY_COLUMNS), "forecast_days": 0}
    total = sum(y for _, y, _ in matched)
    sse = sum((p - y)**2 for _, y, p in matched)
    variation = sum((y - total/count)**2 for _, y, _ in matched)
    absolute = sum(abs(p - y) for _, y, p in matched)

    def mae(start, end):
        errors = [abs(p - y) for h, y, p in matched if start <= h <= end]
        return divide(sum(errors), len(errors))

    return {
        "forecast_mae": absolute/count, "forecast_rmse": math.sqrt(sse/count),
        "forecast_wape": divide(absolute, total),
        "forecast_bias": sum(p - y for _, y, p in matched)/count,
        "forecast_smape": sum(2 * abs(p - y)/(abs(p)+abs(y)) if p or y else 0
                              for _, y, p in matched)/count,
        "forecast_r2": 1 - sse/variation if variation else None,
        "forecast_days": count, "forecast_mae_1_7": mae(1, 7),
        "forecast_mae_8_14": mae(8, 14), "forecast_mae_15_30": mae(15, 30),
    }


def regression_scores(hours, predicted_hours, onset, predicted_onset, sales, predicted_sales):
    """One ML Test row. Onset uses actual events, demand uses observed hours in stock."""
    import numpy as np
    result = {}
    for prefix, actual, prediction in (("duration", hours, predicted_hours),
                                       ("demand", sales, predicted_sales)):
        if np.shape(actual) != np.shape(prediction):
            raise ValueError(f"{prefix}: размеры факта и прогноза различаются")
        scores = regression(actual, prediction)
        result.update({f"{prefix}_{name}": scores[name] for name in ("mae", "rmse", "wape", "bias")})
    if np.shape(onset) != np.shape(predicted_onset):
        raise ValueError("Размеры факта и прогноза начала дефицита различаются")
    err = np.abs(np.asarray(onset, float) - np.asarray(predicted_onset, float))
    result["onset_mae"] = float(err.mean()) if len(err) else None
    result["onset_within_1h"] = float((err <= 1).mean()) if len(err) else None
    return result


def _csv_cells(values, row):
    # Human-readable exports only. Preserve None in JSON and Nullable(Float64) in ClickHouse.
    numeric = row.get("numeric", {})
    for key, value in values.items():
        if value is not None:
            yield key, value
        elif key in RESOURCES or (key in (*DAILY_COLUMNS, *REGRESSION_COLUMNS) and key not in numeric):
            yield key, MISSING
        else:
            yield key, UNDEFINED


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
                                 "kind": row["kind"], "champion": row["champion"], **dict(_csv_cells(comparison_row(row), row))})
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
        writer = csv.DictWriter(stream, fieldnames=["model_key", "model_name", "refit", "first", "last", *TEST_COLUMNS, *DAILY_COLUMNS])
        writer.writeheader()
        for row in report["models"]:
            values = full_split(row["forecast_metrics"])
            values.update({k: row.get("numeric", {}).get(k) for k in DAILY_COLUMNS})
            writer.writerow({"model_key": row["key"], "model_name": row["name"], "refit": row["champion"],
                             "first": h["first"], "last": h["last"], **dict(_csv_cells(values, row))})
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
        numeric = model.get("numeric", {})
        test = full_split(model["metrics"])
        test.update({k: numeric[k] for k in REGRESSION_COLUMNS if k in numeric})
        groups = (
            ("test", test),
            ("selection", full_split(model.get("validation") or {})),
            ("resource", {key: model.get(key) for key in RESOURCES}),
        )
        if "forecast_metrics" in model:
            forecast = full_split(model["forecast_metrics"])
            forecast.update({k: numeric[k] for k in DAILY_COLUMNS if k in numeric})
            groups += (("forecast", forecast),)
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


def priority_threshold(y, p):
    """Fit the review queue on historical calibration data only (Youden J)."""
    import numpy as np
    from sklearn.metrics import roc_curve
    y, p = np.asarray(y, int), np.asarray(p, float)
    if len(np.unique(y)) < 2:
        return None
    fpr, tpr, thresholds = roc_curve(y, p, drop_intermediate=False)
    gain = tpr - fpr
    if gain.max() <= 0:
        return None
    # Ties: prefer the lower threshold to keep more true alerts.
    i = np.flatnonzero(np.isclose(gain, gain.max(), rtol=0, atol=1e-12))[-1]
    return float(thresholds[i])


def priority_metrics(y, p, threshold, fp_cost, fn_cost):
    """Secondary operating point. Never replaces the actual cost comparison."""
    if threshold is None:
        return None
    counts = confusion(y, p, threshold)
    tn, fp, fn, tp = (counts[k] for k in ("tn", "fp", "fn", "tp"))
    n = tp + fp + fn + tn
    sensitivity, specificity = ratio(tp, tp + fn), ratio(tn, tn + fp)
    balanced = ((sensitivity + specificity) / 2
                if sensitivity is not None and specificity is not None else None)
    return {**counts, "threshold": threshold, "n": n, "alert_share": ratio(tp + fp, n),
            "sensitivity": sensitivity, "specificity": specificity,
            "precision": ratio(tp, tp + fp), "balanced_accuracy": balanced,
            "cost_per_1000": ratio(1000 * (fp * fp_cost + fn * fn_cost), n)}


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


class RegressionAccumulator:
    """Exact mergeable MAE/RMSE/WAPE/Bias in float64, bounded by one batch."""
    def __init__(self):
        self.n = 0
        self.absolute = self.squared = self.bias = self.actual = 0.
    def add(self, y, p):
        import numpy as np
        y, p = np.asarray(y, dtype=float), np.asarray(p, dtype=float)
        if y.shape != p.shape:
            raise ValueError("regression shape mismatch")
        e = p-y
        self.n += e.size
        self.absolute += float(np.abs(e).sum())
        self.squared += float(np.square(e).sum())
        self.bias += float(e.sum())
        self.actual += float(np.abs(y).sum())
    def metrics(self):
        return dict(n=self.n, mae=self.absolute/self.n if self.n else None,
                    rmse=math.sqrt(self.squared/self.n) if self.n else None,
                    wape=self.absolute/self.actual if self.actual else None,
                    bias=self.bias/self.n if self.n else None)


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
