"""Метрики классификации, регрессии, калибровки и дрейфа."""
from __future__ import annotations

import numpy as np
from sklearn import metrics as m
from .ml_metrics import confusion_extras


def ratio(a: float, b: float) -> float | None:
    """Доля или None, если знаменатель пуст: ноль здесь вводил бы в заблуждение."""
    return float(a / b) if b else None


def cost_threshold(fp_cost: float, fn_cost: float) -> float:
    """Порог, минимизирующий ожидаемую цену при откалиброванной вероятности."""
    if fp_cost < 0 or fn_cost < 0 or fp_cost + fn_cost <= 0:
        raise ValueError("Некорректная цена ошибок")
    return fp_cost / (fp_cost + fn_cost)


def confusion(y, p, t: float) -> dict[str, int]:
    tn, fp, fn, tp = m.confusion_matrix(y, p >= t, labels=[0, 1]).ravel()
    return {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)}


def reliability(y, p, bins: int = 10) -> list[dict]:
    index = np.minimum((p * bins).astype(int), bins - 1)
    return [{"prob": float(p[index == i].mean()), "actual": float(y[index == i].mean()),
             "n": int((index == i).sum())} for i in range(bins) if (index == i).any()]


def classification(y, p, t: float, prior: float, fp_cost: float, fn_cost: float) -> dict:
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
    fpr, tpr, _ = m.roc_curve(y, p)
    precision, recall, _ = m.precision_recall_curve(y, p)

    def thin(x, z):
        ix = np.unique(np.linspace(0, len(x) - 1, min(points, len(x))).astype(int))
        return [[round(float(x[i]), 5), round(float(z[i]), 5)] for i in ix]

    return {"roc": thin(fpr, tpr), "pr": thin(recall[::-1], precision[::-1]),
            "calibration": reliability(np.asarray(y), np.asarray(p))}


def regression(y, p) -> dict:
    y, p = np.asarray(y, float), np.asarray(p, float)
    error = p - y
    total = np.abs(y).sum()
    return {"mae": float(np.abs(error).mean()), "rmse": float(np.sqrt(np.mean(error**2))),
            "bias": float(error.mean()),
            "wape": float(np.abs(error).sum() / total) if total else None, "n": len(y)}


def sweep(y, p) -> list[dict]:
    return [{"threshold": round(float(t), 2), **confusion(y, p, t)}
            for t in np.linspace(0, 1, 101)]


def psi(reference, current) -> float | None:
    """Population Stability Index по децилям эталона."""
    ref, cur = (np.asarray(v, float) for v in (reference, current))
    ref, cur = ref[np.isfinite(ref)], cur[np.isfinite(cur)]
    if len(ref) < 10 or not len(cur):
        return None
    edges = np.unique(np.quantile(ref, np.linspace(0, 1, 11)))[1:-1]
    edges = np.r_[-np.inf, edges, np.inf]
    a = np.maximum(np.histogram(ref, edges)[0] / len(ref), 1e-4)
    b = np.maximum(np.histogram(cur, edges)[0] / len(cur), 1e-4)
    return float(np.sum((b - a) * np.log(b / a)))
