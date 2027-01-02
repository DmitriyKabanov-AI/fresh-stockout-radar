"""Обучение, калибровка, проверка и прогноз ML; метрики и синтетические данные."""
from __future__ import annotations

import logging
import gc
import os
import time
import uuid
import warnings
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import numpy as np
import pandas as pd
import polars as pl
from . import storage as cfg
from .storage import atomic_json, publish_predictions, publish_model_metrics, write_parquet_tables
from . import metrics as mt
from . import low_memory as lm
from .stream_models import (EXTRA_FILES, EXTRA_MODELS, FEATURES, NUMERIC,
                            BatchPreprocessor, NativeXGB, fit_xgboost)
# Public aliases preserve callers and tests of the previous model API.
from .metrics import (confusion_extras, write_full_csv, ratio, cost_threshold, confusion,
                      reliability, classification, curves, regression, sweep, psi)


log = logging.getLogger("radar.model")
warnings.filterwarnings("ignore", message=".*does not have valid feature names.*")


# ── Хронологические выборки ─────────────────────────────────────────────────
FEATURE_NAMES = {**cfg.FEATURE_NAMES, "horizon": "Дней от даты отсечения"}
MONTH_DAYS = cfg.HOLDOUT_DAYS
LABELS = ["target_any", "target_onset", "target_hours", "target_status", "target_hour_sales"]
ANCHOR_COLUMNS = ["dt", *cfg.FEATURES, "profile"]
BASE_COLUMNS = ["dt", "target_date", *FEATURES]


@dataclass
class Splits:
    train: pd.DataFrame
    calibration: pd.DataFrame
    selection: pd.DataFrame
    current: pd.DataFrame
    planned: pd.DataFrame
    grid: pl.DataFrame
    test_grid: pl.DataFrame
    asof: date
    latest: date
    info: dict = field(default_factory=dict)
    calibration_parts: dict = field(default_factory=dict)
    test: pd.DataFrame | None = None


def _scan() -> pl.LazyFrame:
    return pl.scan_parquet(cfg.PROCESSED / "features" / "**" / "*.parquet",
                           hive_partitioning=True)


def _sample(frame: pl.LazyFrame, cap: int, columns: list[str]) -> tuple[pd.DataFrame, int]:
    """Детерминированная верхняя граница размера выборки."""
    engine = "in-memory" if cfg.TARGET_WINDOW == "cycle" else "streaming"
    total = frame.select(pl.len()).collect(engine=engine).item()
    if not total:
        raise ValueError("Пустая хронологическая выборка")
    frame = frame.select(columns)
    if total > cap:
        key = pl.struct("store_id", "product_id", "dt", "horizon").hash(cfg.SEED)
        frame = frame.with_columns(key.alias("_sample_key")).sort("_sample_key").head(cap).drop("_sample_key")
    data = frame.sort("dt", "store_id", "product_id").collect(engine=engine)
    return data.to_pandas(), total


def complete_lag() -> int:
    # Целевая метка полностью наблюдается в выбранную календарную дату.
    return 0


def plan_blocks(first: date, latest: date) -> dict[str, tuple[date, date]]:
    """Режем историю по датам целей. Последний месяц всегда вне оценки ML."""
    last = latest - timedelta(days=complete_lag())
    origin = last - timedelta(days=MONTH_DAYS)
    n = (origin - first).days + 1
    train_days = round(0.80 * n)
    test_days = round(0.10 * n)
    cal_days = n - train_days - test_days
    if cal_days < 6 or test_days < 1:
        raise ValueError("Недостаточно истории для Train, Platt, Selection, ML Test и 30 дней прогноза")
    day = timedelta(days=1)
    cal_start = first + timedelta(days=train_days)
    selection_start = cal_start + timedelta(days=cal_days // 2)
    test_start = origin - timedelta(days=test_days - 1)
    return {
        "train": (first, cal_start - day),
        "calibration": (cal_start, selection_start - day),
        "selection": (selection_start, test_start - day),
        "test": (test_start, origin),
        "forecast": (origin + day, last),
    }


def calendar(frame: pl.LazyFrame) -> pl.LazyFrame:
    """Изменяем лишь известный заранее календарь; история остаётся на dt."""
    return frame.with_columns(
        (pl.col("dt") + pl.duration(days=pl.col("horizon"))).alias("target_date")
    ).with_columns(
        pl.col("target_date").dt.weekday().cast(pl.Float32).alias("next_dow"),
        (pl.col("target_date").dt.weekday() >= 6).cast(pl.Float32).alias("next_weekend"),
        pl.col("target_date").dt.month().cast(pl.Float32).alias("next_month"),
        (pl.col("target_date").dt.ordinal_day() * (2 * np.pi / 365.25)).sin().cast(pl.Float32).alias("next_doy_sin"),
        (pl.col("target_date").dt.ordinal_day() * (2 * np.pi / 365.25)).cos().cast(pl.Float32).alias("next_doy_cos"),
    )


def labels(data: pl.LazyFrame, end: date, start: date | None = None) -> pl.LazyFrame:
    lag = complete_lag()
    days = data.filter(pl.col("dt") <= end)
    if start is not None:
        days = days.filter(pl.col("dt") >= start)
    today = days.filter(pl.col("dt") <= end - timedelta(days=lag))
    if start is not None:
        today = today.filter(pl.col("dt") >= start)
    today = today.select("store_id", "product_id", pl.col("dt").alias("target_date"),
                         pl.col("observed_status").alias("_status"), pl.col("observed_sales").alias("_sales"))
    start_hour = 0 if cfg.TARGET_WINDOW == "cycle" else cfg.OPEN_HOUR
    n_hours = len(cfg.forecast_hours())
    today = today.with_columns(
        pl.col("_status").list.slice(start_hour, n_hours).alias("target_status"),
        pl.col("_sales").list.slice(start_hour, n_hours).alias("target_hour_sales"))
    status = pl.col("target_status")
    return today.with_columns(status.alias("_window")).with_columns(
        (pl.col("target_date") + pl.duration(days=lag)).alias("label_end"),
        (pl.col("_window").list.sum() > 0).cast(pl.Int32).alias("target_any"),
        pl.col("target_status").list.sum().cast(pl.Int32).alias("target_hours"),
        pl.when(pl.col("_window").list.sum() > 0)
          .then(pl.col("_window").list.arg_max()).otherwise(None).cast(pl.Int32).alias("target_onset")
    ).select("store_id", "product_id", "target_date", "label_end", *LABELS)



def _compact(frame):
    # Numeric matrices are ~4 bytes/cell; dates/nullable onset remain separate.
    return frame.with_columns(
        pl.col(c).cast(pl.Int32) for c in cfg.IDS + ["horizon"]
    ).with_columns(
        pl.col(c).cast(pl.Float32) for c in NUMERIC if c != "horizon"
    )


def full_training_block(data, start, end, *, hourly=False, uniform_horizons=True):
    parts, total = [], 0
    targets = LABELS if hourly else LABELS[:3]
    columns = [*BASE_COLUMNS, "label_end", *targets] + (["profile"] if hourly else [])
    for grid, observed in lm.target_chunks(data, start, end, profile=hourly, seed=cfg.SEED,
                                           max_horizon=MONTH_DAYS, chunk_days=cfg.FULL_CHUNK_DAYS,
                                           uniform_horizons=uniform_horizons):
        total += observed
        if not grid.height:
            continue
        lo, hi = grid["target_date"].min(), grid["target_date"].max()
        part = grid.lazy().join(labels(data, hi, lo).select("store_id", "product_id",
                                  "target_date", "label_end", *targets),
                                 on=["store_id", "product_id", "target_date"], how="inner").select(columns).collect()
        if part.height != grid.height:
            raise RuntimeError("Нарушена полнота присоединения меток")
        if hourly:
            part = part.with_columns(pl.col("profile", "target_hour_sales").cast(pl.List(pl.Float32)),
                                     pl.col("target_status").cast(pl.List(pl.Int8)))
        parts.append(_compact(part).to_pandas())
    if not parts:
        raise ValueError(f"Нет прогнозируемых целей {start}—{end}")
    result = pd.concat(parts, ignore_index=True, copy=False)
    return result, total


def training_block(data: pl.LazyFrame, start: date, end: date, cap: int, *, hourly=False):
    if cfg.FULL_DATASET:
        return full_training_block(data, start, end, hourly=hourly)

    # Один равномерно выбранный допустимый горизонт на исторический снимок.
    # Не раздуваем 7,9 млн строк в 238 млн.
    lag = complete_lag()
    candidates = data.filter(pl.col("dt").is_between(start - timedelta(days=1),
                                                      end - timedelta(days=lag + 1)))
    min_h = pl.max_horizontal(pl.lit(1), (pl.lit(start) - pl.col("dt")).dt.total_days())
    max_h = pl.min_horizontal(pl.lit(MONTH_DAYS), (pl.lit(end) - pl.col("dt")).dt.total_days() - lag)
    candidates = candidates.filter(max_h >= min_h)
    key = pl.struct("store_id", "product_id", "dt").hash(cfg.SEED)
    anchors = ANCHOR_COLUMNS if hourly else ["dt", *cfg.FEATURES]
    candidates = candidates.select(anchors).with_columns(
        (min_h + (key % (max_h - min_h + 1).cast(pl.UInt64)).cast(pl.Int32))
        .cast(pl.Int32).alias("horizon"))
    # Only the small calibration-fit block needs hourly labels for the comparison.
    targets = LABELS if hourly else LABELS[:3]
    part = calendar(candidates).join(
        labels(data, end, start).select("store_id", "product_id", "target_date", "label_end", *targets),
        on=["store_id", "product_id", "target_date"], how="inner")
    columns = [*BASE_COLUMNS, "label_end", *targets]
    if hourly:
        columns.append("profile")
    return _sample(part, cap, columns)


def forecast_grid(data: pl.LazyFrame, origin: date, days: int = MONTH_DAYS) -> pl.DataFrame:
    """Матрица прогнозов целиком построена по снимку на origin, без будущих X."""
    anchors = data.filter(pl.col("dt") == origin).select(ANCHOR_COLUMNS)
    horizon = pl.DataFrame({"horizon": pl.Series(range(1, days + 1), dtype=pl.Int32)})
    grid = calendar(anchors.join(horizon.lazy(), how="cross")).sort("horizon", "store_id", "product_id").collect()
    if not grid.height:
        raise ValueError(f"Нет данных на границе отсечения {origin}")
    return grid.with_row_index("plan_index")


def matched_labels(data: pl.LazyFrame, grid: pl.DataFrame, end: date) -> pd.DataFrame:
    # Факт присоединяется по точному ID и дате. Неизвестный факт — не нулевой.
    if cfg.FULL_DATASET:
        parts = []
        for lo, hi in lm.intervals(grid["target_date"].min(), grid["target_date"].max(), cfg.FULL_CHUNK_DAYS):
            subset = grid.filter(pl.col("target_date").is_between(lo, hi))
            if subset.is_empty():
                continue
            part = subset.lazy().join(labels(data, min(end, hi), lo),
                        on=["store_id", "product_id", "target_date"], how="inner").collect()
            part = part.with_columns(pl.col("target_hour_sales").cast(pl.List(pl.Float32)),
                                     pl.col("target_status").cast(pl.List(pl.Int8)))
            parts.append(part.to_pandas())
        if not parts:
            return pd.DataFrame()
        return pd.concat(parts, ignore_index=True, copy=False).sort_values("plan_index").reset_index(drop=True)
    return grid.lazy().join(
        labels(data, end, grid["target_date"].min()), on=["store_id", "product_id", "target_date"], how="inner"
    ).sort("plan_index").collect().to_pandas()


def describe_split(frame, start, end, available):
    return {"start": str(start), "end": str(end), "rows": len(frame),
            "rows_available": available, "prevalence": float(frame.target_any.mean())}


def evaluation_date(meta: dict, asof: str | None = None) -> date:
    # Явная дата задаёт конец Forecast. Без неё используем весь датасет.
    latest = date.fromisoformat(asof or meta["date_max"])
    if latest > date.fromisoformat(meta["date_max"]):
        raise ValueError("Конец прогноза выходит за последнюю известную дату")
    return latest


def _test_grid(data: pl.LazyFrame, start: date, end: date, cap: int) -> tuple[pl.DataFrame, int]:
    """Непересекающиеся окна до 30 дней, каждое из одного снимка.

    До выбора champion читаем только ключи доступных фактов. У каждого ключа
    (магазин, товар, целевая дата) ровно один горизонт и один снимок.
    """
    day = timedelta(days=1)
    anchors = []
    cut = start - day
    while cut < end:
        anchors.append(cut)
        cut += timedelta(days=MONTH_DAYS)
    origin_rows = data.filter(pl.col("dt").is_in(anchors)).select(ANCHOR_COLUMNS)
    horizon = pl.DataFrame({"horizon": pl.Series(range(1, MONTH_DAYS+1), dtype=pl.Int32)})
    forecast = calendar(origin_rows.join(horizon.lazy(), how="cross")).filter(pl.col("target_date") <= end)
    keys = data.filter(pl.col("dt").is_between(start, end)).select(
        "store_id", "product_id", pl.col("dt").alias("target_date"))
    available = forecast.join(keys, on=["store_id", "product_id", "target_date"], how="semi")
    total = available.select(pl.len()).collect().item()
    if not total:
        raise ValueError("В ML Test нет прогнозов с наблюдаемым фактом")
    if cfg.FULL_DATASET:
        # Legacy fixed-origin test is only used in sampled mode.
        return available.collect(), total
    # Hash only IDs and dates. Never sample by target or by the model's output.
    key = pl.struct("store_id", "product_id", "target_date").hash(cfg.SEED)
    sample = (available.with_columns(key.alias("_order"))
              .sort("_order", "store_id", "product_id", "target_date")
              .head(cap).drop("_order").collect())
    return sample, total


def _balanced_unit(train_rows: int, calibration_rows: int, selection_rows: int, test_rows: int) -> int:
    """Единица равна 5% объёма. Все лимиты являются верхними границами."""
    unit = min(train_rows // 16, calibration_rows, selection_rows, test_rows // 2,
               cfg.TRAIN_CAP // 16, cfg.EVAL_CAP // 2)
    if unit < 1:
        raise ValueError("Для 80/5/5/10 нужны минимум 16/1/1/2 строки и ненулевые лимиты")
    return unit


def load_full_splits(meta, asof=None):
    latest = evaluation_date(meta, asof)
    data = _scan()
    first = date.fromisoformat(meta["date_min"])
    blocks = lm.date_blocks(data, first, latest, MONTH_DAYS)
    origin = blocks["test"][1]
    history = data.filter(pl.col("dt") <= origin)
    out, info = {}, {}
    for name in ("calibration", "selection", "train"):
        start, end = blocks[name]
        out[name], available = full_training_block(
            history, start, end, hourly=name == "calibration", uniform_horizons=name != "selection")
        info[name] = describe_split(out[name], start, end, available)
        log.info("Full-data %s: %s/%s (без сэмплирования)", name, len(out[name]), available)
    start, end = blocks["test"]
    grids, available = [], 0
    for part, count in lm.target_chunks(history, start, end, profile=True, seed=cfg.SEED,
                                          max_horizon=MONTH_DAYS, chunk_days=cfg.FULL_CHUNK_DAYS):
        available += count
        if part.height:
            grids.append(_compact(part).with_columns(pl.col("profile").cast(pl.List(pl.Float32))))
    if not grids:
        raise ValueError("Нет прогнозируемых целей ML Test")
    test_grid = pl.concat(grids, rechunk=False).with_row_index("plan_index")
    info["test"] = {"start": str(start), "end": str(end), "rows": test_grid.height,
                    "rows_available": available}
    fit, sel = info["calibration"], info.pop("selection")
    n = fit["rows"] + sel["rows"]
    info["calibration"] = {"start": fit["start"], "end": sel["end"], "rows": n,
        "rows_available": fit["rows_available"] + sel["rows_available"],
        "prevalence": (fit["prevalence"]*fit["rows"] + sel["prevalence"]*sel["rows"])/n}
    for key, value in info.items():
        value["excluded_no_history"] = value["rows_available"]-value["rows"]
    grid = forecast_grid(history, origin)
    planned = grid.to_pandas()
    current = planned[planned.horizon == 1].copy().reset_index(drop=True)
    return Splits(**out, current=current, planned=planned, grid=grid, test_grid=test_grid,
                  asof=origin, latest=latest, info=info, calibration_parts={"fit": fit, "selection": sel})


def load_splits(meta: dict, asof: str | None = None) -> Splits:
    if cfg.FULL_DATASET:
        return load_full_splits(meta, asof)

    latest = evaluation_date(meta, asof)
    data = _scan()
    if not {"observed_status", "observed_sales"}.issubset(data.collect_schema().names()):
        raise RuntimeError("Нужны признаки версии 3. Повторите prepare.")
    blocks = plan_blocks(date.fromisoformat(meta["date_min"]), latest)
    origin = blocks["test"][1]
    history = data.filter(pl.col("dt") <= origin)
    cap = min(cfg.TRAIN_CAP // 16, cfg.EVAL_CAP // 2)
    if cap < 1:
        raise ValueError("Для 80/10/10 требуются TRAIN_CAP >= 16, EVAL_CAP >= 2")
    out, totals, info = {}, {}, {}
    log.info("ML Test: снимки до %s, прогноз последнего месяца не входит в выборки", origin)
    test_grid, total_test = _test_grid(history, *blocks["test"], 2 * cap)
    cap = min(cap, len(test_grid) // 2)
    # Prepare the smaller blocks first, so that the Train allocation is bounded.
    for name in ("calibration", "selection", "train"):
        start, end = blocks[name]
        limit = (16 if name == "train" else 1) * cap
        if limit < 1:
            raise ValueError("Слишком мало доступных ключей ML Test для 80/10/10")
        log.info("ML: подготовка %s (%s — %s), cap=%s", name, start, end, f"{limit:,}")
        out[name], totals[name] = training_block(history, start, end, limit, hourly=name == "calibration")
        if name != "train":
            cap = min(cap, len(out[name]))
    unit = _balanced_unit(len(out["train"]), len(out["calibration"]), len(out["selection"]), len(test_grid))
    for name in ("train", "calibration", "selection"):
        n = unit * (16 if name == "train" else 1)
        if len(out[name]) != n:
            out[name] = out[name].sample(n=n, random_state=cfg.SEED).sort_values(
                ["dt", "store_id", "product_id"]).reset_index(drop=True)
        info[name] = describe_split(out[name], *blocks[name], totals[name])
        log.info("ML: %s — %s из %s строк", name, n, totals[name])
    fit, sel = info["calibration"], info.pop("selection")
    info["calibration"] = {
        "start": fit["start"], "end": sel["end"], "rows": unit * 2,
        "rows_available": fit["rows_available"] + sel["rows_available"],
        "prevalence": (fit["prevalence"] + sel["prevalence"]) / 2,
    }
    test_grid = test_grid.head(2 * unit).sort("target_date", "store_id", "product_id").with_row_index("plan_index")
    info["test"] = {"start": str(blocks["test"][0]), "end": str(origin),
                    "rows": len(test_grid), "rows_available": total_test}
    log.info("ML 80/10/10: %s / %s / %s. Forecast отдельно: %s — %s",
             16*unit, 2*unit, 2*unit, *blocks["forecast"])
    grid = forecast_grid(history, origin)
    planned = grid.to_pandas()
    current = planned[planned.horizon == 1].copy().reset_index(drop=True)
    return Splits(**out, current=current, planned=planned, grid=grid, test_grid=test_grid,
                  asof=origin, latest=latest, info=info, calibration_parts={"fit": fit, "selection": sel})


# ── Модели ──────────────────────────────────────────────────────────────────
class Encoder:
    """Словарь ID строится только по обучению; новый ID получает код −1."""

    def __init__(self, train: pd.DataFrame) -> None:
        self.vocab = {c: np.sort(train[c].unique()) for c in cfg.IDS}

    def __call__(self, d: pd.DataFrame) -> pd.DataFrame:
        x = d[FEATURES].copy()
        for c, vocab in self.vocab.items():
            values = x[c].to_numpy()
            pos = np.clip(np.searchsorted(vocab, values), 0, len(vocab) - 1)
            x[c] = np.where(vocab[pos] == values, pos, -1).astype("int32")
        for c in NUMERIC:
            x[c] = x[c].astype("float32")
        return x


class CatBoostModel:
    name, family = "CatBoost", "gbdt"

    def fit(self, x, y):
        from catboost import CatBoostClassifier
        from catboost import Pool
        params = dict(
            iterations=cfg.ITERATIONS, depth=7, learning_rate=0.08, random_seed=cfg.SEED,
            thread_count=cfg.THREADS, max_ctr_complexity=1, verbose=False,
            allow_writing_files=False)
        self.m = CatBoostClassifier(**params)
        if cfg.FULL_DATASET:
            pool = Pool(x, y, cat_features=cfg.IDS)
            pool.quantize()
            self.m.fit(pool)
        else:
            self.m.fit(x, y, cat_features=cfg.IDS)
        return self

    def raw(self, x):
        return self.m.predict_proba(x)[:, 1]

    def contributions(self, x):
        from catboost import Pool
        return self.m.get_feature_importance(
            Pool(x, cat_features=cfg.IDS), type="ShapValues")[:, :-1]

    def save(self, folder: Path) -> Path:
        path = folder / FILES["catboost"]
        self.m.save_model(str(path))
        return path


class LightGBMModel:
    name, family = "LightGBM", "gbdt"

    def fit(self, x, y):
        from lightgbm import LGBMClassifier
        self.m = LGBMClassifier(
            n_estimators=cfg.ITERATIONS, num_leaves=127, learning_rate=0.06,
            min_child_samples=80, subsample=0.8, subsample_freq=1, colsample_bytree=0.8,
            cat_smooth=50, random_state=cfg.SEED, n_jobs=cfg.THREADS, deterministic=True,
            force_row_wise=not cfg.FAST_IN_MEMORY, force_col_wise=cfg.FAST_IN_MEMORY, histogram_pool_size=1024 if cfg.FAST_IN_MEMORY else -1, verbose=-1).fit(x, y, categorical_feature=cfg.IDS)
        return self

    def raw(self, x):
        return self.m.predict_proba(x)[:, 1] if hasattr(self.m, "predict_proba") else self.m.booster_.predict(x)

    def contributions(self, x):
        return self.m.booster_.predict(x, pred_contrib=True)[:, :-1]

    def save(self, folder: Path) -> Path:
        path = folder / FILES["lightgbm"]
        self.m.booster_.save_model(str(path))
        return path


class XGBoostModel:
    name, family, key = "XGBoost", "gbdt", "xgboost"

    def fit(self, x, y):
        if cfg.FULL_DATASET and not cfg.FAST_IN_MEMORY:
            self.m = fit_xgboost(x, y, forest=False)
            return self
        from xgboost import XGBClassifier
        self.m = XGBClassifier(
            n_estimators=cfg.ITERATIONS, max_depth=8, learning_rate=0.07, subsample=0.8,
            colsample_bytree=0.8, min_child_weight=20, tree_method="hist", max_bin=256,
            random_state=cfg.SEED, n_jobs=cfg.THREADS, eval_metric="logloss").fit(x, y)
        return self

    def raw(self, x):
        return self.m.predict_proba(x)[:, 1]

    def contributions(self, x):
        from xgboost import DMatrix
        return self.m.get_booster().predict(DMatrix(x), pred_contribs=True)[:, :-1]

    def save(self, folder: Path) -> Path:
        path = folder / FILES[self.key]
        self.m.save_model(str(path))
        return path


class RandomForestModel(XGBoostModel):
    """Один раунд параллельных деревьев, сэмплирование строк и признаков."""

    name, family, key = "Random Forest", "forest", "random_forest"

    def fit(self, x, y):
        if cfg.FULL_DATASET and not cfg.FAST_IN_MEMORY:
            self.m = fit_xgboost(x, y, forest=True)
            return self
        from xgboost import XGBRFClassifier
        self.m = XGBRFClassifier(
            n_estimators=min(128, cfg.ITERATIONS), max_depth=9,
            learning_rate=1.0, subsample=0.8, colsample_bynode=0.5,
            min_child_weight=20, tree_method="hist", max_bin=256,
            random_state=cfg.SEED, n_jobs=cfg.THREADS, eval_metric="logloss").fit(x, y)
        return self


class LogRegModel:
    """Линейная модель: числовые признаки, город и категория. Магазин и товар
    представлены их историей, а не тысячами отдельных столбцов."""

    name, family = "Логистическая регрессия", "linear"
    onehot = ["city_id", "first_category_id", "management_group_id", "next_dow", "next_month"]

    def fit(self, x, y):
        from sklearn.compose import ColumnTransformer
        from sklearn.impute import SimpleImputer
        from sklearn.linear_model import LogisticRegression
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import OneHotEncoder, StandardScaler

        self.numeric = [c for c in NUMERIC if c not in self.onehot]
        if cfg.FULL_DATASET:
            from scipy.sparse import vstack
            self.prep = BatchPreprocessor(self.numeric, self.onehot, cfg.TRAIN_BATCH).fit(x)
            z = vstack([self.prep.transform(x.iloc[start:start+cfg.TRAIN_BATCH])
                        for start in range(0, len(x), cfg.TRAIN_BATCH)], format="csr", dtype=np.float32)
            self.center = np.asarray(z.mean(0)).ravel()
            self.m = LogisticRegression(max_iter=400, C=0.5, random_state=cfg.SEED).fit(z, y)
            return self
        self.prep = ColumnTransformer([
            ("num", make_pipeline(SimpleImputer(strategy="median"), StandardScaler()),
             self.numeric),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=cfg.FULL_DATASET,
                                  dtype=np.float32), self.onehot)], sparse_threshold=1.0 if cfg.FULL_DATASET else .3)
        z = self.prep.fit_transform(x).astype("float32")
        self.center = np.asarray(z.mean(0)).ravel()
        self.m = LogisticRegression(max_iter=400, C=0.5, random_state=cfg.SEED).fit(z, y)
        return self

    def raw(self, x):
        return self.m.predict_proba(self.prep.transform(x).astype("float32"))[:, 1]

    def contributions(self, x):
        z = self.prep.transform(x)
        if hasattr(z, "toarray"):
            z = z.toarray()
        z = (z - self.center) * self.m.coef_[0]
        names = self.prep.get_feature_names_out()
        out = np.zeros((len(x), len(FEATURES)))
        for j, name in enumerate(names):
            column = name.split("__", 1)[1]
            if name.startswith("cat__"):
                column = column.rsplit("_", 1)[0]
            out[:, FEATURES.index(column)] += z[:, j]
        return out

    def save(self, folder: Path) -> Path:
        import joblib
        path = folder / FILES["logreg"]
        joblib.dump({"prep": self.prep, "model": self.m, "center": self.center}, path)
        return path


MODELS = {"catboost": CatBoostModel, "lightgbm": LightGBMModel,
          "xgboost": XGBoostModel, "logreg": LogRegModel, "random_forest": RandomForestModel}
BASELINES = {
    "history": ("Доля дней с дефицитом за 28 дней", lambda d: d.oos_rate28.fillna(0).to_numpy(float)),
    "never": ("Всегда «хватит»", lambda d: np.zeros(len(d))),
    "always": ("Всегда «закончится»", lambda d: np.ones(len(d))),
}


FILES = {"catboost": "catboost.cbm", "lightgbm": "lightgbm.txt",
         "xgboost": "xgboost.ubj", "logreg": "logreg.joblib", "random_forest": "random_forest.ubj"}


MODELS.update(EXTRA_MODELS)
FILES.update(EXTRA_FILES)


class Platt:
    """Regularised logistic calibration. Only the calibration block supplies labels."""

    @staticmethod
    def logit(p):
        p = np.clip(np.asarray(p, dtype=float), 1e-6, 1 - 1e-6)
        return np.log(p / (1 - p)).reshape(-1, 1)

    @classmethod
    def design(cls, p, x):
        logit = cls.logit(p)
        if x is None:
            return logit
        # The same raw risk is less informative at long lead times. All context
        # comes from the origin snapshot, never the target day or its labels.
        horizon = x["horizon"].to_numpy(float)
        near = 1 / np.sqrt(horizon)
        rate = x["oos_rate28"].to_numpy(float)
        trend = x["oos_rate14"].to_numpy(float) - rate
        # The base classifiers already see the calendar. Do not estimate a new
        # weekend effect from just a few weekends in a short calibration period.
        tomorrow = (horizon == 1).astype(float)
        closed = x["oos_close_today"].to_numpy(float)
        slots = len(cfg.forecast_hours())
        hours = x["oos_today"].to_numpy(float) / slots
        # Separate frequency from severity. Normalize by days with a stockout
        # and damp very sparse histories (roughly one positive day in 28).
        positive_days = np.maximum(rate, .05)
        fraction = x["oos_mean28"].to_numpy(float) / slots
        duration = fraction / positive_days
        after_onset = (1 - x["onset_mean28"].to_numpy(float) / slots - fraction) / positive_days
        sales_cv = np.clip(x["sales_std28"].to_numpy(float) /
                           (x["sales_mean28"].to_numpy(float) + 1e-4), 0, 3)
        return np.column_stack((
            logit, near, logit[:, 0] * near, rate, rate * near, trend, tomorrow,
            tomorrow * logit[:, 0], tomorrow * closed, tomorrow * hours,
            duration, after_onset, sales_cv, x["product_oos_today"].to_numpy(float) / slots,
            x["store_oos_today"].to_numpy(float) / slots, x["oos_mean7"].to_numpy(float) / slots,
        ))

    def fit(self, p, y, x=None):
        from sklearn.linear_model import LogisticRegression
        # Use the simple slope/intercept for short histories or rare outcomes.
        positives = np.count_nonzero(y)
        self.context = (x is not None and min(positives, len(y) - positives) >= 100
                        and x["horizon"].nunique() > 1)
        design = self.design(p, x if self.context else None)
        self.m = LogisticRegression(C=1.0, max_iter=300).fit(design, y)
        return self

    def __call__(self, p, x=None):
        if self.context and x is None:
            raise ValueError("Для калибровки нужны исходные признаки и горизонт")
        design = self.design(p, x if self.context else None)
        return self.m.predict_proba(design)[:, 1].astype(float)

    @classmethod
    def from_params(cls, params):
        from sklearn.linear_model import LogisticRegression
        obj = cls()
        obj.context = "context_coef" in params
        obj.m = LogisticRegression()
        obj.m.coef_ = np.array([[params["coef"], *params.get("context_coef", [])]], dtype=float)
        obj.m.intercept_ = np.array([params["intercept"]])
        obj.m.classes_ = np.array([0, 1])
        obj.m.n_features_in_ = obj.m.coef_.shape[1]
        return obj

    def params(self):
        params = {"coef": float(self.m.coef_[0, 0]), "intercept": float(self.m.intercept_[0])}
        if self.context:
            params["context_coef"] = self.m.coef_[0, 1:].tolist()
        return params


class OnsetModel:
    """Распределение часа начала дефицита при условии, что он случится."""

    # Магазин и товар описаны их историей: 24 класса на тысячах ID учатся
    # в десятки раз дольше и точности не прибавляют.
    def fit(self, x, slots):
        from catboost import CatBoostClassifier
        self.m = CatBoostClassifier(
            loss_function="MultiClass", iterations=max(60, cfg.ITERATIONS // 2), depth=6,
            learning_rate=0.12, random_seed=cfg.SEED, thread_count=cfg.THREADS,
            verbose=False, allow_writing_files=False).fit(x[NUMERIC], slots)
        self.classes = np.asarray(self.m.classes_, int).ravel()
        return self

    def distribution(self, x):
        out = np.zeros((len(x), cfg.ONSET_SLOTS))
        for start in range(0, len(x), cfg.PREDICT_BATCH):
            end = min(start + cfg.PREDICT_BATCH, len(x))
            out[start:end, self.classes] = self.m.predict_proba(x.iloc[start:end][NUMERIC])
        return out / out.sum(1, keepdims=True)

    @staticmethod
    def median(dist):
        return (np.cumsum(dist, 1) >= 0.5 - 1e-12).argmax(1)


def fit_duration(x, hours):
    from catboost import CatBoostRegressor
    return CatBoostRegressor(
        loss_function="RMSE", iterations=cfg.ITERATIONS // 2, depth=6, learning_rate=0.1,
        random_seed=cfg.SEED, thread_count=cfg.THREADS, max_ctr_complexity=1, verbose=False,
        allow_writing_files=False).fit(x, hours, cat_features=cfg.IDS)


def lost_by_hour(p, dist, expected_hours, profile):
    """Ожидаемый недопроданный спрос по всем часам целевого окна.

    Вероятность пустой полки в час h растёт как p · P(начало ≤ h); уровень
    приводится к прогнозу длительности.
    """
    shape = p[:, None] * np.cumsum(dist, 1)[:, :len(cfg.forecast_hours())]
    total = np.maximum(shape.sum(1, keepdims=True), 1e-9)
    empty = np.minimum(shape * (expected_hours[:, None] / total), 1)
    return profile * empty


def category_demand_profile(report: dict, history: pl.LazyFrame, cohort: pl.DataFrame, lookback: int = 84) -> dict:
    """CatBoost условного спроса на позицию: только наблюдаемые часы наличия.

    Агрегируем по категории, дате, часу; веса равны числу доступных
    позиций, поэтому нулевые продажи при наличии учитываются, а часы
    дефицита не превращаются в нулевой спрос. Последние семь дней истории
    используются для временной проверки, затем модель переобучается
    на всей доступной истории до origin. Будущий факт не используется.
    """
    from catboost import CatBoostRegressor
    origin = date.fromisoformat(report["holdout"]["origin"])
    start = origin - timedelta(days=lookback-1)
    cohort = cohort.select("store_id", "product_id", "first_category_id").unique()
    ids = sorted(cohort["first_category_id"].unique().to_list())
    expr = []
    for h in range(24):
        status = pl.col("observed_status").list.get(h, null_on_oob=True)
        sales = pl.col("observed_sales").list.get(h, null_on_oob=True)
        available = (status == 0) & sales.is_finite() & (sales >= 0)
        expr.extend([pl.when(available).then(sales).otherwise(0).sum().alias(f"s{h}"),
                     available.fill_null(False).sum().alias(f"n{h}")])
    aggregates = (history.filter(pl.col("dt").is_between(start, origin))
                  .select("dt", "store_id", "product_id", "observed_status", "observed_sales")
                  .join(cohort.lazy(), on=["store_id", "product_id"], how="inner")
                  .group_by("dt", "first_category_id").agg(*expr).collect(engine="in-memory"))
    records = []
    for r in aggregates.iter_rows(named=True):
        for h in range(24):
            if r[f"n{h}"]:
                records.append((r["dt"], str(r["first_category_id"]), r["dt"].weekday(), h,
                                r[f"s{h}"]/r[f"n{h}"], r[f"n{h}"]))
    frame = pd.DataFrame(records, columns=["date", "category", "weekday", "hour", "rate", "n"])
    meta = {"version": 1, "origin": str(origin), "start": str(start), "unit": "normalized_sales_per_position_hour",
            "method": "CatBoostRegressor", "observations": int(frame.n.sum()), "validation_mae": None, "categories": []}
    if frame.empty:
        return meta
    features = ["category", "weekday", "hour"]
    def fit(data):
        return CatBoostRegressor(iterations=220, depth=6, learning_rate=.08,
            loss_function="RMSE", random_seed=cfg.SEED, thread_count=cfg.THREADS,
            verbose=False, allow_writing_files=False, allow_const_label=True, bootstrap_type="No").fit(
                data[features], data.rate, sample_weight=data.n, cat_features=["category"])
    cutoff = origin - timedelta(days=7)
    train, validation = frame[frame.date <= cutoff], frame[frame.date > cutoff]
    if len(train) >= 2 and len(validation):
        pred = (np.full(len(validation), np.average(train.rate, weights=train.n))
                if train.rate.nunique() == 1 or len(train[features].drop_duplicates()) < 2
                else np.maximum(0, fit(train).predict(validation[features])))
        meta["validation_mae"] = float(np.average(np.abs(pred-validation.rate), weights=validation.n))
    if len(frame) < 2 or frame.rate.nunique() == 1 or len(frame[features].drop_duplicates()) < 2:
        meta["method"] = "historical_mean"
        predict = lambda x: np.full(len(x), np.average(frame.rate, weights=frame.n))
    else:
        fitted = fit(frame)
        predict = fitted.predict
    for cat in ids:
        x = pd.DataFrame([(str(cat), d, h) for d in range(7) for h in range(24)], columns=features)
        rates = np.maximum(0, predict(x)).reshape(7,24)
        count = int(frame.loc[frame.category == str(cat), "n"].sum())
        meta["categories"].append({"id": cat, "observations": count, "rates": rates.tolist()})
    return meta


def restore_explainer(folder: Path, key: str):
    """Восстанавливаем сохранённую модель без обучения и без чтения Test."""
    instance = MODELS[key]()
    if key in EXTRA_MODELS:
        return instance.restore(folder)
    if key == "catboost":
        from catboost import CatBoostClassifier
        instance.m = CatBoostClassifier(thread_count=cfg.THREADS)
        instance.m.load_model(str(folder / FILES[key]))
    elif key == "lightgbm":
        from lightgbm import Booster
        booster = Booster(model_file=str(folder / FILES[key]))
        # Сохранён именно Booster, а не sklearn-обёртка.
        from types import SimpleNamespace
        instance.m = SimpleNamespace(booster_=booster)
    elif key == "logreg":
        import joblib
        saved = joblib.load(folder / FILES[key])
        if "center" not in saved:
            # Старые артефакты не содержат среднего вектора Train.
            return None
        instance.prep, instance.m, instance.center = saved["prep"], saved["model"], saved["center"]
    else:
        from xgboost import Booster
        booster = Booster(params={"nthread": cfg.THREADS})
        booster.load_model(str(folder / FILES[key]))
        instance.m = NativeXGB(booster)
    return instance


def materialize_analytics(report: dict, *, encoder=None, classifier=None, onset=None, duration=None) -> Path:
    """Срезы H=1…30: тот же p из month_forecasts и обученные вспомогательные модели.

    Все X берутся из origin. Факт присоединяется по точному ID и дате только
    после вывода прогнозов; отсутствующее наблюдение остаётся null.
    """
    import pyarrow.parquet as pq
    from catboost import CatBoostClassifier, CatBoostRegressor

    folder = cfg.ART / report["run_id"]
    meta = cfg.read_json(folder / "model.json")
    weights = folder / "forecast" if "refit" in meta else folder
    if "refit" in meta:
        meta = {**meta, "vocabulary": meta["refit"]["vocabulary"]}
    if (meta["features"] != FEATURES or meta["target_window"] != cfg.TARGET_WINDOW
            or meta.get("feature_window_version") != cfg.FEATURE_WINDOW_VERSION):
        raise ValueError("Конфигурация признаков или TARGET_WINDOW не совпадает с сохранённой моделью")
    origin = date.fromisoformat(report["holdout"]["origin"])
    days = int(report["holdout"]["days"])
    if encoder is None:
        encoder = Encoder.__new__(Encoder)
        encoder.vocab = {k: np.asarray(v) for k, v in meta["vocabulary"].items()}
    if classifier is None:
        classifier = restore_explainer(weights, report["champion"])
    if onset is None:
        onset = OnsetModel()
        onset.m = CatBoostClassifier(thread_count=cfg.THREADS)
        onset.m.load_model(str(weights / "onset.cbm"))
        onset.classes = np.asarray(onset.m.classes_, int).ravel()
    if duration is None:
        duration = CatBoostRegressor(thread_count=cfg.THREADS)
        duration.load_model(str(weights / "duration.cbm"))
    grid = forecast_grid(_scan(), origin, days)
    probabilities = (pl.scan_parquet(folder / "month_forecasts.parquet")
                     .filter(pl.col("model") == report["champion"])
                     .select("plan_index", "store_id", "product_id", "target_date", "p"))
    grid = grid.join(probabilities.collect(), on=["plan_index", "store_id", "product_id", "target_date"], how="left")
    if grid["p"].null_count() or grid.height != report["holdout"]["planned"]:
        raise ValueError("Матрица прогнозов не совпадает с исходным снимком")
    # Факт относится к тем же календарным суткам, что и прогноз.
    # Неизвестный факт не превращается в 0.
    end = date.fromisoformat(report["holdout"].get("evaluation_through", str(origin + timedelta(days=days + complete_lag()))))
    facts = (labels(_scan(), end, origin + timedelta(days=1))
             .select("store_id", "product_id", "target_date",
                     pl.col("target_hour_sales").list.sum().alias("observed_sales"),
                     pl.col("target_hours").alias("observed_hours"))
             .collect(engine="in-memory"))
    # Для прежней логистической модели сохраняем доступное точное объяснение H=1.
    first_explanations = {}
    if classifier is None:
        from .api import load_predictions
        first_explanations = {(r["store_id"], r["product_id"]): (r["factors"], r["factor_values"])
                              for r in load_predictions(report)}
    output = folder / "analytics_month.parquet"
    temporary = output.with_suffix(".tmp")
    writer = None
    try:
        for h in range(1, days + 1):
            log.info("Аналитика: начало H=%s/%s", h, days)
            day = grid.filter(pl.col("horizon") == h).sort("plan_index")
            prepared = day.to_pandas()
            x = encoder(prepared)
            p = prepared.p.to_numpy(float)
            dist = onset.distribution(x)
            slots = onset.median(dist)
            hours = p * np.clip(duration.predict(x), 0, len(cfg.forecast_hours()))
            demand = np.stack(prepared.profile.to_numpy()).astype(float)
            lost = lost_by_hour(p, dist, hours, demand)
            if classifier is not None:
                values = classifier.contributions(x)
                top = np.argsort(-np.abs(values), axis=1)[:, :6]
                factors = [[FEATURES[j] for j in indices] for indices in top]
                factor_values = [np.round(v[ix], 5).tolist() for v, ix in zip(values, top)]
            else:
                found = [first_explanations.get((r.store_id, r.product_id), ([], [])) if h == 1 else ([], [])
                         for r in prepared.itertuples()]
                factors, factor_values = map(list, zip(*found))
            out = day.select("horizon", "target_date", "city_id", "store_id", "product_id",
                             "first_category_id", "oos_rate28", "history_days").with_columns(
                pl.Series("probability", p), pl.Series("onset_slot", slots),
                pl.Series("onset_dist", np.round(dist, 5).tolist(), dtype=pl.List(pl.Float64)),
                pl.Series("expected_hours", hours), pl.Series("lost_demand", lost.sum(1)),
                pl.Series("demand_forecast", demand.sum(1)),
                pl.Series("profile", np.round(demand, 5).tolist(), dtype=pl.List(pl.Float64)),
                pl.Series("factors", factors, dtype=pl.List(pl.String)),
                pl.Series("factor_values", factor_values, dtype=pl.List(pl.Float64)),
            ).join(facts.filter(pl.col("target_date") == origin + timedelta(days=h)),
                   on=["store_id", "product_id", "target_date"], how="left").rename(
                       {"observed_sales": "sales_today", "observed_hours": "oos_today"})
            arrow = out.to_arrow()
            if writer is None:
                writer = pq.ParquetWriter(temporary, arrow.schema, compression="zstd")
            writer.write_table(arrow)
            log.info("Аналитика: горизонт %s/%s", h, days)
        writer.close()
        writer = None
        os.replace(temporary, output)
    finally:
        if writer is not None:
            writer.close()
        temporary.unlink(missing_ok=True)
    cfg.materialize_recovery(report)
    return output


# ── Расчёт ──────────────────────────────────────────────────────────────────
class Timer:
    def __init__(self) -> None:
        self.rows: list[dict] = []
        self._t = time.perf_counter()
        self.probe = lm.StageProbe(cfg.ROOT)

    def add(self, stage, expression, inputs, output, rows=None, kind="ml") -> float:
        now = time.perf_counter()
        seconds = round(now - self._t, 3)
        self._t = now
        self.rows.append({"stage": stage, "kind": kind, "expression": expression,
                          "inputs": inputs, "output": output, "rows": rows, "seconds": seconds, "resources": self.probe.take()})
        log.info("%s: %.1f с", stage, seconds)
        return seconds


def _refit_dates(first: date, origin: date) -> tuple[date, date]:
    """Reserve the last 5% of known days for calibration, including the origin."""
    days = max(3, round(((origin - first).days + 1) * 0.05))
    end = origin - timedelta(days=days)
    return end, end + timedelta(days=1)


def backtest(meta: dict, champion: str, first_test: date) -> list[dict]:
    """Дополнительные исторические окна целиком до начала ML Test."""
    orig = date.fromisoformat(meta["date_min"])
    lag = complete_lag()
    days = min(MONTH_DAYS, (first_test - orig).days // 7)
    if days < 3:
        return []
    data = _scan()
    rows = []
    for k in range(cfg.BACKTEST_FOLDS, 0, -1):
        end = first_test - timedelta(days=1 + lag + (k - 1) * days)
        start = end - timedelta(days=days - 1)
        cut = start - timedelta(days=1)
        if (cut - orig).days < 3 * days:
            continue
        log.info("Backtest: %d/%d (%s — %s), %s", cfg.BACKTEST_FOLDS-k+1, cfg.BACKTEST_FOLDS, start, end, champion)
        train_end, cal_start = _refit_dates(orig, cut)
        history = data.filter(pl.col("dt") <= cut)
        tr, _ = training_block(history, orig, train_end, max(1, cfg.TRAIN_CAP // 2))
        cal, _ = training_block(history, cal_start, cut, max(1, cfg.EVAL_CAP // 2))
        if min(tr.target_any.nunique(), cal.target_any.nunique()) < 2:
            log.warning("Backtest %s: для обучения и калибровки нужны оба класса", start)
            continue
        enc = Encoder(tr)
        if cfg.FAST_IN_MEMORY:
            import tempfile
            from .isolated_models import fit_saved
            with tempfile.TemporaryDirectory(prefix="backtest-", dir=cfg.PROCESSED) as tmp:
                candidate = fit_saved(champion, enc(tr), tr.target_any.to_numpy(int), Path(tmp))
        else:
            candidate = MODELS[champion]().fit(enc(tr), tr.target_any.to_numpy(int))
        xc = enc(cal)
        raw = _predict_batches(candidate, None, xc, champion + " Backtest Calibration")
        calibrator = Platt().fit(raw, cal.target_any.to_numpy(int), xc)
        grid = forecast_grid(history, cut, days)
        planned = _predict_batches(candidate, calibrator, enc(grid.to_pandas()), champion + " Backtest")
        del candidate, xc, raw, cal
        te = matched_labels(data, grid, end + timedelta(days=lag))
        if te.empty:
            continue
        y = te.target_any.to_numpy(int)
        p = planned[te.plan_index.to_numpy()]
        score = mt.classification(y, p, mt.cost_threshold(cfg.COST_FP, cfg.COST_FN),
                                  float(tr.target_any.mean()), cfg.COST_FP, cfg.COST_FN)
        rows.append({"train_end": str(train_end), "calibration_start": str(cal_start),
                     "calibration_end": str(cut), "start": str(start), "end": str(end), "n": len(te),
                     "prevalence": float(y.mean()), "roc_auc": score["roc_auc"],
                     "average_precision": score["average_precision"], "brier_score": score["brier_score"]})
    return rows


def _predict_batches(classifier, calibration, x, name):
    out = np.empty(len(x), dtype=float)
    last_log = time.perf_counter()
    for start in range(0, len(x), cfg.PREDICT_BATCH):
        end = min(start + cfg.PREDICT_BATCH, len(x))
        batch = x.iloc[start:end]
        raw = classifier.raw(batch)
        out[start:end] = raw if calibration is None else calibration(raw, batch)
        now = time.perf_counter()
        if now - last_log >= 30 or end == len(x):
            log.info("ML %s inference: %s/%s (%.1f%%)", name, f"{end:,}", f"{len(x):,}", 100*end/len(x))
            last_log = now
    return out


def _fit_auxiliary(train, x_train, folder):
    positive = np.flatnonzero(train.target_any.to_numpy() == 1)
    ix = positive if cfg.FULL_DATASET else positive[::max(1, (len(positive) + 249_999) // 250_000)]
    if not len(ix):
        raise ValueError("Нет дефицитов для моделей часа начала и длительности")
    x = x_train.iloc[ix]
    if cfg.FAST_IN_MEMORY:
        from . import isolated_models as iso
        import tempfile
        from catboost import CatBoostClassifier, CatBoostRegressor
        with tempfile.TemporaryDirectory(prefix="aux-", dir=cfg.PROCESSED) as tmp:
            path = Path(tmp) / "positive.arrow"
            iso.write_matrix(path, x, train.target_onset.to_numpy()[ix].astype(int))
            iso.invoke("aux", "onset", path, folder)
            iso.write_matrix(path, x, train.target_hours.to_numpy(float)[ix])
            iso.invoke("aux", "duration", path, folder)
        onset = OnsetModel()
        onset.m = CatBoostClassifier(thread_count=cfg.THREADS)
        onset.m.load_model(str(folder / "onset.cbm"))
        onset.classes = np.asarray(onset.m.classes_, int).ravel()
        duration = CatBoostRegressor(thread_count=cfg.THREADS)
        duration.load_model(str(folder / "duration.cbm"))
        return onset, duration, ix
    onset = OnsetModel().fit(x, train.target_onset.to_numpy()[ix].astype(int))
    duration = fit_duration(x, train.target_hours.to_numpy(float)[ix])
    onset.m.save_model(str(folder / "onset.cbm"))
    duration.save_model(str(folder / "duration.cbm"))
    return onset, duration, ix


def _onset_features(rows, risk):
    # All features are known at the snapshot or calendar-based.
    return np.column_stack((risk, rows.onset_mean28, rows.onset_today,
                            rows.oos_rate28, rows.horizon, rows.next_weekend)).astype(np.float32)


def _demand_features(rows, risk, profile, i, hour):
    return np.column_stack((risk[i], profile[i, hour], hour, rows.horizon.to_numpy()[i],
                            rows.next_weekend.to_numpy()[i])).astype(np.float32)


def _fit_comparison(cal, probabilities):
    """Fit small model-specific regressors before accessing Test. No change to deployment.

    Stacking data: only the Platt block, after Train and before Selection. All rows
    use the same event mask and the same deterministic in-stock sample.
    """
    from catboost import CatBoostRegressor

    def fit(x, target, loss):
        # A constant target has an exact constant fit, even on a tiny sample.
        if not len(target):
            return None
        if np.ptp(target) == 0:
            return float(target[0])
        if all(np.unique(col).size == 1 for col in x.T):
            return float(np.median(target) if loss == "MAE" else np.mean(target))
        return CatBoostRegressor(loss_function=loss, iterations=min(60, max(10, cfg.ITERATIONS)),
                                 depth=5, learning_rate=.1, random_seed=cfg.SEED, thread_count=cfg.THREADS,
                                 verbose=False, allow_writing_files=False).fit(x, target)

    pos = cal.target_any.to_numpy() == 1
    onset = cal.target_onset.to_numpy()[pos].astype(float)
    profile = np.stack(cal.profile.to_numpy())
    available = np.stack(cal.target_status.to_numpy()) == 0
    idx = np.flatnonzero(available)
    if not cfg.FULL_DATASET and len(idx) > 200_000:
        idx = np.random.default_rng(cfg.SEED).choice(idx, 200_000, replace=False)
    i, hour = np.unravel_index(idx, available.shape)
    # Forecast the residual of the historical hourly profile, never a lost sale.
    residual = np.stack(cal.target_hour_sales.to_numpy())[i, hour] - profile[i, hour]
    models = {}
    for key, risk in probabilities.items():
        log.info("ML: регрессии начала дефицита и спроса для %s", key)
        models[key] = (fit(_onset_features(cal, risk)[pos], onset, "MAE"),
                       fit(_demand_features(cal, risk, profile, i, hour), residual, "RMSE"))
    return models, {"fit": "calibration.fit", "onset_rows": len(onset), "demand_hours": len(idx)}


def _score_comparison(rows, probabilities, models, conditional, profile, observed, available):
    """Identical Test cohort for all rows, including rules. Bound peak RAM to one model."""
    def predict(model, x):
        if isinstance(model, float):
            return np.full(len(x), model)
        return model.predict(x, thread_count=cfg.THREADS)

    events = rows.target_any.to_numpy() == 1
    true_onset = rows.target_onset.to_numpy()[events].astype(float)
    actual_hours = rows.target_hours.to_numpy(float)
    sales = None if cfg.FULL_DATASET else observed[available]
    width = profile.shape[1]
    result = {}
    for key, risk in probabilities.items():
        onset_model, demand_model = models[key]
        slots = predict(onset_model, _onset_features(rows, risk))
        slots = np.clip(np.rint(slots), 0, width - 1)
        # For full mode accumulate exact sufficient statistics over hourly batches
        # rather than allocating a flattened vector of all observed hours.
        if cfg.FULL_DATASET:
            stats = mt.RegressionAccumulator()
            for start in range(0, len(rows), 8192):
                i, h = np.nonzero(available[start:start+8192])
                if not len(i):
                    continue
                i = i + start
                pred = profile[i, h].astype(float)
                if demand_model is not None:
                    pred += predict(demand_model, _demand_features(rows, risk, profile, i, h))
                stats.add(observed[i, h], np.maximum(0, pred))
            rs = mt.regression_scores(actual_hours, risk * conditional, true_onset,
                                      slots[events], np.array([]), np.array([]))
            rs.update({"demand_"+k: v for k,v in stats.metrics().items() if k != "n"})
            result[key] = rs
        else:
            # Availability is used only to score. Its actual value is never a feature.
            sales_hat = profile[available].copy()
            if demand_model is not None:
                offset = 0
                for start in range(0, len(rows), 8192):
                    i, h = np.nonzero(available[start:start+8192])
                    if not len(i):
                        continue
                    x = _demand_features(rows, risk, profile, i + start, h)
                    sales_hat[offset:offset+len(i)] += predict(demand_model, x)
                    offset += len(i)
            result[key] = mt.regression_scores(
                actual_hours, risk * conditional, true_onset, slots[events], sales, np.maximum(0, sales_hat))
    return result, {"onset_events": len(true_onset), "demand_hours": int(available.sum()) if cfg.FULL_DATASET else len(sales), "duration_rows": len(rows)}


def _refit_champion(s, champion, folder):
    """Фиксированный победитель Selection. Новые веса и отдельный Platt до origin."""
    history = _scan().filter(pl.col("dt") <= s.asof)
    first = date.fromisoformat(s.info["train"]["start"])
    end, cal_start = _refit_dates(first, s.asof)
    log.info("Forecast: повторное обучение %s до %s, Platt %s — %s", champion, end, cal_start, s.asof)
    train, count = training_block(history, first, end, cfg.TRAIN_CAP)
    cal, cal_count = training_block(history, cal_start, s.asof, max(1, cfg.EVAL_CAP // 2))
    if min(train.target_any.nunique(), cal.target_any.nunique()) < 2:
        raise ValueError("Для финального обучения и Platt необходимы наблюдения обоих классов")
    encoder = Encoder(train)
    xt = encoder(train)
    weights = folder / "forecast"
    if weights.exists():
        import shutil
        shutil.rmtree(weights)
    weights.mkdir()
    if cfg.FAST_IN_MEMORY:
        from .isolated_models import fit_saved
        model = fit_saved(champion, xt, train.target_any.to_numpy(int), weights)
    else:
        model = MODELS[champion]().fit(xt, train.target_any.to_numpy(int))
        model.save(weights)
    xc = encoder(cal)
    raw = _predict_batches(model, None, xc, champion + " Refit Calibration")
    calibrator = Platt().fit(raw, cal.target_any.to_numpy(int), xc)
    priority = mt.priority_threshold(cal.target_any, calibrator(raw, xc))
    del xc, raw
    onset, duration, _ = _fit_auxiliary(train, xt, weights)
    refit = {"champion": champion, "train": describe_split(train, first, end, count),
             "calibration": describe_split(cal, cal_start, s.asof, cal_count),
             "file": "forecast/" + FILES[champion], "platt": calibrator.params(),
             "priority_threshold": priority,
             "vocabulary": {k: v.tolist() for k, v in encoder.vocab.items()}}
    return encoder, model, calibrator, onset, duration, refit


def _evaluate_forecast(s, meta, run_id, folder, table, planned_p, threshold, refit):
    """Все вероятности зафиксированы. Только здесь открываем факт последнего месяца."""
    first = s.asof + timedelta(days=1)
    last = s.asof + timedelta(days=MONTH_DAYS)
    facts = labels(_scan(), last, first).select("store_id", "product_id", "target_date",
                                                pl.col("target_any").alias("y"))
    grid = (s.grid.lazy().select("plan_index", "store_id", "product_id", "city_id", "first_category_id",
                                 "dt", "target_date", "horizon")
            .join(facts, on=["store_id", "product_id", "target_date"], how="left")
            .sort("plan_index").collect())
    if grid.height != len(s.planned):
        raise ValueError("Присоединение факта изменило размер прогноза")
    known = grid.filter(pl.col("y").is_not_null())
    if not known.height:
        raise ValueError("За отдельный месяц нет фактов для проверки прогнозов")
    matched = known["plan_index"].to_numpy()
    y = known["y"].to_numpy()
    prior = refit["train"]["prevalence"]
    daily_by_model = {}
    ranges = [(np.flatnonzero(s.planned.horizon.to_numpy() == h),
               np.flatnonzero(known["horizon"].to_numpy() == h)) for h in range(1, MONTH_DAYS+1)]
    for row in table:
        key = row["key"]
        values = planned_p[key]
        predictions = values[matched]
        row["forecast_metrics"] = mt.classification(y, predictions, threshold, prior, cfg.COST_FP, cfg.COST_FN)
        if row["kind"] == "model":
            priority = refit["priority_threshold"] if key == refit["champion"] else row["priority_threshold"]
            row["forecast_priority"] = mt.priority_metrics(y, predictions, priority, cfg.COST_FP, cfg.COST_FN)
        daily = []
        for h, (all_ix, ix) in enumerate(ranges, 1):
            probs, actual = predictions[ix], y[ix]
            c = mt.confusion(actual, probs, threshold) if len(ix) else dict.fromkeys(("tn","fp","fn","tp"), 0)
            daily.append({"date": str(s.asof + timedelta(days=h)), "horizon": h,
                          "forecasts": len(all_ix), "n": len(ix),
                          "expected": float(values[all_ix].sum()),
                          "matched_expected": float(probs.sum()) if len(ix) else None,
                          "actual": int(actual.sum()) if len(ix) else None,
                          "alerts": int((values[all_ix] >= threshold).sum()),
                          "accuracy": (c["tp"] + c["tn"]) / len(ix) if len(ix) else None,
                          "cost_per_1000": (c["fp"] * cfg.COST_FP + c["fn"] * cfg.COST_FN) * 1000 / len(ix) if len(ix) else None,
                          **c})
        daily_by_model[key] = daily
        row["numeric"].update(mt.daily_errors(daily))
    write_parquet_tables(folder / "month_forecasts.parquet", (
        grid.with_columns(pl.lit(run_id).alias("run_id"), pl.lit(key).alias("model"),
                          pl.lit(threshold).alias("threshold"), pl.Series("p", values)).to_arrow()
        for key, values in planned_p.items()))
    return {"origin": str(s.asof), "first": str(first), "last": str(last), "days": MONTH_DAYS,
            "latest_observed": meta["date_max"], "evaluation_through": str(last),
            "method": "direct_multi_horizon", "planned": len(s.planned), "evaluated": known.height,
            "pairs_at_origin": len(s.current), "calibration_parts": s.calibration_parts,
            "daily_by_model": daily_by_model, "prior": prior,
            "refit": {key: refit[key] for key in ("champion", "train", "calibration")}}


def run(meta: dict, asof: str | None = None, publish: bool = True,
        random_forest: bool | None = None) -> dict:
    if random_forest is None:
        random_forest = cfg.INCLUDE_RANDOM_FOREST
    timer = Timer()
    log.info("ML: подготовка выборок, cap Train=%s, Eval=%s, threads=%s, iterations=%s", f"{cfg.TRAIN_CAP:,}", f"{cfg.EVAL_CAP:,}", cfg.THREADS, cfg.ITERATIONS)
    s = load_splits(meta, asof)
    timer.add("Хронологические выборки", "Хронологические блоки около 80/10/10 + 30 дней отдельно" if cfg.FULL_DATASET else "80/10/10 по строкам + 30 дней отдельно",
              "processed/features", "Train, Calibration (fit + selection), ML Test",
              sum(v["rows"] for v in s.info.values()))
    y = {k: getattr(s, k).target_any.to_numpy(int)
         for k in ("train", "calibration", "selection")}
    if any(len(np.unique(v)) < 2 for v in y.values()):
        raise ValueError("В Train и двух частях Calibration нужны оба класса.")
    log.info("ML: кодирование признаков Train, Calibration, Selection и сетки")
    encode = Encoder(s.train)
    test_x = s.test_grid.to_pandas()
    if cfg.FAST_IN_MEMORY:
        # Keep only the test matrix needed later for auxiliary inference/SHAP.
        x = {"test": encode(test_x)}
    else:
        x = {k: encode(getattr(s, k)) for k in (*y, "current", "planned")}
        x["test"] = encode(test_x)
    prior = float(y["train"].mean())
    threshold = mt.cost_threshold(cfg.COST_FP, cfg.COST_FN)

    def score(labels, p):
        return mt.classification(labels, p, threshold, prior, cfg.COST_FP, cfg.COST_FN)

    state = None
    if cfg.FULL_DATASET:
        lm.check_disk(cfg.ROOT, cfg.MIN_FREE_DISK_GB)
        state, folder = lm.checkpoint(meta, s.asof, random_forest)
        run_id = state["run_id"]
    else:
        run_id = uuid.uuid4().hex
        folder = cfg.ART / run_id
        folder.mkdir(parents=True)
    shared = None
    if cfg.FAST_IN_MEMORY:
        import shutil
        from . import isolated_models as iso
        shared = cfg.PROCESSED / "ml-work" / run_id
        if shared.exists():
            shutil.rmtree(shared)
        shared.mkdir(parents=True)
        for k in (*y, "planned"):
            lm.check_disk(cfg.ROOT, cfg.MIN_FREE_DISK_GB)
            log.info("ML: общая матрица %s (%s строк)", k, f"{len(getattr(s, k)):,}")
            iso.write_matrix(shared / (k + ".arrow"), encode(getattr(s, k)), y.get(k))
        iso.write_matrix(shared / "test.arrow", x["test"])
        cfg.atomic_json(shared / "config.json", {"prior": prior})
        gc.collect()
        timer.add("Подготовка общих матриц", "Float32/Int32 Arrow IPC, один снимок для всех моделей",
                  "Train, Platt, Selection, Test, Forecast", "processed/ml-work (временно)",
                  sum(len(v) for v in y.values()) + len(test_x) + len(s.planned))
    calibrators, cal_p, planned_p, test_p, table = {}, {}, {}, {}, []
    fitted_keys = []
    best_model, best_key, best_cost = None, None, float("inf")
    candidates = [(k, cls) for k, cls in MODELS.items() if k != "random_forest" or random_forest]
    # Fit/calibrate/infer one candidate at a time; keep only the current
    # selection leader in RAM. All model weights remain on disk. Test labels
    # are not accessed until *every* candidate has predicted the full grid.
    for index, (key, cls) in enumerate(candidates, 1):
        log.info("ML [%d/%d] %s: начало fit (%s строк)", index, len(candidates), cls.name, f"{len(y['train']):,}")
        started = time.perf_counter()
        lm.check_disk(cfg.ROOT, cfg.MIN_FREE_DISK_GB if cfg.FULL_DATASET else 0)
        saved = state["models"].get(key) if state else None
        weight = folder / FILES[key]
        reusable = bool(saved and weight.is_file() and weight.stat().st_size == saved["size"] and lm.file_hash(weight) == saved["sha256"])
        if cfg.FAST_IN_MEMORY:
            iso.invoke("candidate", key, shared, folder, *(["--reuse"] if reusable else []))
            result = cfg.read_json(shared / "result.json")
            train_seconds = saved["seconds"] if reusable else result["seconds"]
            if not reusable and state is not None:
                lm.mark_fit(state, key, weight, train_seconds)
            with np.load(shared / "prediction.npz") as values:
                cal_p[key], test_p[key], planned_p[key] = values["cal"], values["test"], values["forecast"]
            (shared / "prediction.npz").unlink()
            (shared / "result.json").unlink()
            calibrators[key] = Platt.from_params(result["platt"])
            validation = result["validation"]
            row = {"key": key, "name": cls.name, "kind": "model", "validation": validation,
                   "train_seconds": round(train_seconds, 2), "size_bytes": weight.stat().st_size,
                   "inference_ms_per_1000": result["inference_ms_per_1000"]}
            fitted_keys.append(key)
            table.append(row)
            timer.add(f"Модель · {cls.name}", "Fit → Platt → Selection → Test → Forecast; exit subprocess",
                      "Общие матрицы полного датасета", FILES[key], len(y["train"]))
            if validation["cost_per_1000"] < best_cost:
                best_key, best_cost = key, validation["cost_per_1000"]
            log.info("ML [%d/%d] %s: Selection Cost=%.4f, fit %.1f с; процесс завершён",
                     index, len(candidates), cls.name, validation["cost_per_1000"], train_seconds)
            continue
        if reusable:
            item = restore_explainer(folder, key)
            train_seconds = saved["seconds"]
            log.info("Checkpoint: %s восстановлен, тест/калибровка пересчитываются", key)
        else:
            item = cls().fit(x["train"], y["train"])
            train_seconds = time.perf_counter() - started
            item.save(folder)
            if state is not None:
                lm.mark_fit(state, key, weight, train_seconds)
        log.info("ML [%d/%d] %s: fit %.1f с; Platt, Selection и сохранение", index, len(candidates), cls.name, train_seconds)
        raw_cal = _predict_batches(item, None, x["calibration"], cls.name + " Calibration")
        calibrator = Platt().fit(raw_cal, y["calibration"], x["calibration"])
        cal_p[key] = calibrator(raw_cal, x["calibration"])
        calibrators[key] = calibrator
        size = weight.stat().st_size
        validation = score(y["selection"], _predict_batches(item, calibrator, x["selection"], cls.name + " Selection"))
        row = {"key": key, "name": cls.name, "kind": "model",
               "validation": validation, "train_seconds": round(train_seconds, 2), "size_bytes": size}
        fitted_keys.append(key)
        table.append(row)
        timer.add(f"Обучение, {cls.name}", "Логистическая калибровка с учётом горизонта",
                  f"{len(FEATURES)} признаков", FILES[key], len(y["train"]))
        if validation["cost_per_1000"] < best_cost:
            best_model, best_key, best_cost = (None if cfg.FULL_DATASET else item), key, validation["cost_per_1000"]
        log.info("ML [%d/%d] %s: Selection Cost=%.4f", index, len(candidates), cls.name, validation["cost_per_1000"])
        test_p[key] = _predict_batches(item, calibrator, x["test"], cls.name + " Test")
        # Keep the model selector functional for every candidate on the monthly chart.
        started = time.perf_counter()
        planned_p[key] = _predict_batches(item, calibrator, x["planned"], cls.name + " Forecast")
        row["inference_ms_per_1000"] = (time.perf_counter() - started) * 1_000_000 / len(x["planned"])
        timer.add(f"Инференс, {cls.name}", "predict + Platt до присоединения факта", "Test и отдельный прогноз",
                  "вероятности", len(x["test"]) + len(x["planned"]))
        del item
        gc.collect()
    for key, (name, fn) in BASELINES.items():
        cal_p[key] = fn(s.calibration)
        test_p[key] = fn(test_x)
        started = time.perf_counter()
        planned_p[key] = fn(s.planned)
        elapsed = time.perf_counter() - started
        # These resources describe only the risk estimator. Rules have no weights.
        table.append({"key": key, "name": name, "kind": "baseline",
                      "validation": score(y["selection"], fn(s.selection)),
                      "train_seconds": 0.0, "size_bytes": 0,
                      "inference_ms_per_1000": elapsed * 1_000_000 / len(s.planned)})
    champion = best_key
    model, platt = (restore_explainer(folder, champion) if cfg.FULL_DATASET else best_model), calibrators[champion]
    log.info("ML: champion=%s (выбран на Selection)", champion)
    for row in table:
        if row["kind"] == "model":
            row["priority_threshold"] = mt.priority_threshold(y["calibration"], cal_p[row["key"]])
    comparison, fit_info = _fit_comparison(s.calibration, cal_p)
    del cal_p
    timer.add("Регрессии для сравнения моделей", "Час начала и поправка к профилю продаж",
              "Calibration · fit", "Оценка на независимом ML Test", len(s.calibration))
    log.info("ML: присоединение независимого Test")
    # Отложенный факт читается только после формирования полного набора
    # прогнозов всех моделей и фиксации champion. На ML Test веса остаются исходными.
    s.test = matched_labels(_scan(), s.test_grid, s.asof)
    if not np.array_equal(s.test.plan_index.to_numpy(), np.arange(len(test_x))):
        raise ValueError("Изменились ключи ML Test. Повторите расчёт после проверки признаков.")
    y["test"] = s.test.target_any.to_numpy(int)
    s.info["test"]["prevalence"] = float(y["test"].mean())
    for r in table:
        key = r["key"]
        log.info("ML Test: метрики %s", r["name"])
        r["metrics"] = score(y["test"], test_p[key])
        if r["kind"] == "model":
            r["test_priority"] = mt.priority_metrics(
                y["test"], test_p[key], r["priority_threshold"], cfg.COST_FP, cfg.COST_FN)
        r["curves"] = mt.curves(y["test"], test_p[key]) if r["kind"] == "model" and len(np.unique(y["test"])) == 2 else None
    reference = next(r for r in table if r["key"] == "never")["metrics"]["cost_per_1000"]
    for r in table:
        r["champion"] = r["key"] == champion
        r["cost_delta"] = (r["metrics"]["cost_per_1000"] / reference - 1) if reference else None
    table.sort(key=lambda r: r["metrics"]["cost_per_1000"])
    p = test_p[champion]

    log.info("ML: запись независимого scored_test.parquet")
    scored = pl.DataFrame({"store_id": s.test.store_id, "product_id": s.test.product_id,
                           "dt": s.test.dt, "target_date": s.test.target_date,
                           "horizon": s.test.horizon, "y": y["test"]})
    pending_test = cfg.PROCESSED / f"scored_test_{run_id}.parquet"
    write_parquet_tables(pending_test, (
        scored.with_columns(pl.lit(run_id).alias("run_id"), pl.lit(k).alias("model"),
                            pl.Series("p", v.astype(float, copy=False)), pl.lit(threshold).alias("threshold")).to_arrow()
        for k, v in test_p.items()))
    timer.add("Оценка ML Test", "Исторические снимки 1–30 дней, модель зафиксирована на Selection",
              "Test", "scored_test.parquet", len(p) * len(test_p))
    log.info("ML: оценка моделей начала и длительности дефицита на ML Test")
    if cfg.FAST_IN_MEMORY:
        xt, _ = iso.read_matrix(shared / "train.arrow")
        onset, duration, cap = _fit_auxiliary(s.train, xt, folder)
        del xt
        shutil.rmtree(shared)

    else:
        onset, duration, cap = _fit_auxiliary(s.train, x["train"], folder)
    if cfg.FULL_DATASET:
        for k in ("train", "calibration", "selection", "planned"):
            x.pop(k, None)
        gc.collect()
    dist_test = None
    hit = y["test"] == 1
    actual = s.test.target_onset.to_numpy()[hit].astype(int)
    if cfg.FULL_DATASET:
        medians = np.empty(len(s.test), dtype=np.int16)
        for start in range(0, len(s.test), cfg.PREDICT_BATCH):
            end = min(start + cfg.PREDICT_BATCH, len(s.test))
            medians[start:end] = onset.median(onset.distribution(x["test"].iloc[start:end]))
        guess = medians[hit]
        del medians
    else:
        dist_test = onset.distribution(x["test"])
        guess = onset.median(dist_test)[hit]
    typical = int(np.median(s.train.target_onset.to_numpy()[cap]))

    def onset_score(pred):
        error = np.abs(pred - actual)
        return {"mae": float(error.mean()) if len(error) else None,
                "within_1h": float((error <= 1).mean()) if len(error) else None,
                "n": int(hit.sum())}

    n_open = len(cfg.forecast_hours())
    conditional = np.empty(len(s.test), dtype=float)
    for start in range(0, len(s.test), cfg.PREDICT_BATCH):
        end = min(start + cfg.PREDICT_BATCH, len(s.test))
        conditional[start:end] = np.clip(duration.predict(x["test"].iloc[start:end]), 0, n_open)
    hours_test = p * conditional
    timer.add("Начало и длительность дефицита", "p · E[часы | дефицит]", "строки с дефицитом",
              "onset.cbm и duration.cbm", len(cap))

    # Оценка профиля спроса там, где товар был на полке и спрос виден.
    profile = np.stack(s.test.profile.to_numpy()).astype(np.float32 if cfg.FULL_DATASET else float)
    observed = np.stack(s.test.target_hour_sales.to_numpy()).astype(np.float32 if cfg.FULL_DATASET else float)
    available = np.stack(s.test.target_status.to_numpy()) == 0

    numeric, test_info = _score_comparison(s.test, test_p, comparison, conditional, profile, observed, available)
    for row in table:
        row["numeric"] = numeric[row["key"]]
    del comparison, conditional
    timer.add("Регрессия на ML Test", "Длительность, час начала и почасовой спрос по каждой строке",
              "Наблюдаемые факты", "10 показателей на модель", len(s.test) * len(table))
    if cfg.FULL_DATASET:
        demand_stat = mt.RegressionAccumulator()
        for start in range(0, len(s.test), 8192):
            end = min(len(s.test), start+8192)
            mask = available[start:end]
            demand_stat.add(observed[start:end][mask], profile[start:end][mask])
        full_test_demand = demand_stat.metrics()
        observed = available = profile = None
        gc.collect()
    sample = s.train.sample(min(len(s.train), 50_000), random_state=cfg.SEED)
    if cfg.FULL_DATASET:
        s.train = s.calibration = s.selection = pd.DataFrame()
        s.test_grid = pl.DataFrame()
        test_x = None
        gc.collect()
    log.info("ML: исторический backtest")
    folds = backtest(meta, champion, date.fromisoformat(s.info["test"]["start"]))
    timer.add("Скользящая проверка", "обучение до окна, оценка на следующих днях",
              "processed/features", f"{len(folds)} окна", sum(f["n"] for f in folds))

    monitored = ["sales_today", "oos_today", "available_rate7", "sales_mean7", "oos_rate28"]
    # Сдвиг признаков измеряется на действительно доступном исходном снимке,
    # а не на факте внутри закрытого месяца.
    drift = [{"date": s.info["test"]["end"], **{f: mt.psi(sample[f], s.test[f]) for f in monitored}}]
    segments = []
    for city, ix in s.test.groupby("city_id").indices.items():
        r = score(y["test"][ix], p[ix])
        segments.append({"city_id": int(city), "n": r["n"], "prevalence": float(y["test"][ix].mean()),
                         "roc_auc": r["roc_auc"], "sensitivity": r["sensitivity"],
                         "precision": r["precision"], "cost_per_1000": r["cost_per_1000"]})
    few = np.random.default_rng(cfg.SEED).choice(len(x["test"]), min(3000, len(x["test"])), False)
    importance = np.abs(model.contributions(x["test"].iloc[few])).mean(0)
    timer.add("Дрейф, города, важность признаков", "PSI; mean |вклад в логит|",
              "тест и обучение", "artifacts/report.json", len(few))

    # Freeze all evaluation results before the second fit. Do not mix the two vocabularies.
    test_onset = {"model": onset_score(guess), "baseline": {**onset_score(np.full(len(actual), typical)),
                                                           "label": cfg.cycle_label(typical)}}
    test_duration = {"model": mt.regression(s.test.target_hours, hours_test),
                     "baseline": mt.regression(s.test.target_hours, s.test.oos_mean7)}
    test_demand = full_test_demand if cfg.FULL_DATASET else mt.regression(observed[available], profile[available])
    test_sweep = mt.sweep(y["test"], p)
    vocab = {k: v.tolist() for k, v in encode.vocab.items()}
    del model, best_model, onset, duration, encode, x, test_x, y, test_p, sample, dist_test, observed, available, profile
    # The large historical DataFrames are no longer used during operational inference.
    s.train = s.calibration = s.selection = pd.DataFrame()
    s.test = None
    gc.collect()
    encode, model, platt, onset, duration, refit = _refit_champion(s, champion, folder)
    x = {"current": encode(s.current)}
    planned_p[champion] = _predict_batches(model, platt, encode(s.planned), champion + " refit")
    timer.add("Повторное обучение рабочей модели", "Новый Train и Platt без фактов закрытого месяца",
              "История до отсечения", "forecast/", refit["train"]["rows"])
    holdout = _evaluate_forecast(s, meta, run_id, folder, table, planned_p, threshold, refit)
    timer.add("Сверка прогноза за месяц", "Горизонты 1–30 по одному снимку",
              "Forecast и наблюдаемый факт", "month_forecasts.parquet", holdout["evaluated"] * len(table))
    trend = [{"date": row["date"], "n": row["n"],
              "actual": row["actual"] / row["n"] if row["n"] else None,
              "predicted": row["matched_expected"] / row["n"] if row["n"] else None,
              "cost_per_1000": row["cost_per_1000"]} for row in holdout["daily_by_model"][champion]]

    log.info("ML: объяснения и прогноз следующего цикла")
    # Прогноз следующего цикла для всех пар.
    cur = s.current
    cp = planned_p[champion][:len(cur)]
    dist = onset.distribution(x["current"])
    slots = onset.median(dist)
    hours = cp * np.clip(duration.predict(x["current"]), 0, n_open)
    demand = np.stack(cur.profile.to_numpy()).astype(float)
    lost = lost_by_hour(cp, dist, hours, demand)
    contributions = model.contributions(x["current"])
    top = np.argsort(-np.abs(contributions), 1)[:, :6]
    rows = []
    for i, r in enumerate(cur.itertuples(index=False)):
        rows.append({
            "target_date": str(r.target_date)[:10], "city_id": int(r.city_id),
            "store_id": int(r.store_id), "product_id": int(r.product_id),
            "first_category_id": int(r.first_category_id), "probability": float(cp[i]),
            "alert": int(cp[i] >= threshold), "onset_slot": int(slots[i]),
            "onset_dist": np.round(dist[i], 5).tolist(), "expected_hours": float(hours[i]),
            "lost_demand": float(lost[i].sum()), "demand_forecast": float(demand[i].sum()),
            "profile": np.round(demand[i], 5).tolist(), "sales_today": float(r.sales_today),
            "oos_today": int(r.oos_today), "oos_rate28": float(r.oos_rate28),
            "history_days": int(r.history_days),
            "factors": [FEATURES[j] for j in top[i]],
            "factor_values": [round(float(contributions[i, j]), 5) for j in top[i]],
        })
    timer.add("Прогноз следующего цикла", "Σ профиль(h) · P(пусто в час h)",
              f"дневные строки за {s.asof}", "таблица predictions", len(rows))
    if publish:
        if state is not None:
            state["publication_started"] = True
            atomic_json(cfg.ART / "full_pending.json", state)
        publish_predictions(run_id, rows)
        timer.add("Запись прогнозов", "INSERT INTO predictions", "прогноз", "ClickHouse",
                  len(rows), kind="storage")
    else:
        atomic_json(cfg.ART / "predictions" / f"{run_id}.json", rows)
    atomic_json(folder / "model.json", {
        "run_id": run_id, "files": {k: FILES[k] for k in fitted_keys},
        "champion": champion, "features": FEATURES, "threshold": threshold,
        "target_window": cfg.TARGET_WINDOW, "feature_window_version": cfg.FEATURE_WINDOW_VERSION, "dataset": meta["dataset"],
        "revision": meta["revision"], "splits": s.info, "holdout": {"origin": str(s.asof), "days": MONTH_DAYS, "method": "direct_multi_horizon"}, "feature_names": FEATURE_NAMES,
        "calibration": {k: v.params() for k, v in calibrators.items()},
        "priority_thresholds": {r["key"]: r["priority_threshold"] for r in table if r["kind"] == "model"},
        "vocabulary": vocab, "refit": refit})

    curve = (cp[:, None] * np.cumsum(dist, 1)).sum(0)
    report = {
        "schema_version": cfg.SCHEMA_VERSION, "run_id": run_id, "source": meta["source"],
        "dataset": meta["dataset"], "revision": meta["revision"],
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "asof": str(s.asof), "target_date": rows[0]["target_date"],
        "target_window": cfg.TARGET_WINDOW, "feature_window_version": cfg.FEATURE_WINDOW_VERSION, "warehouse": publish,
        "cost": {"fp": cfg.COST_FP, "fn": cfg.COST_FN, "threshold": threshold},
        "summary": {
            "pairs": len(rows), "stores": int(cur.store_id.nunique()),
            "products": int(cur.product_id.nunique()), "cities": int(cur.city_id.nunique()),
            "alerts": int((cp >= threshold).sum()), "expected_stockouts": float(cp.sum()),
            "expected_hours": float(hours.sum()), "lost_demand": float(lost.sum()),
            "demand": float(demand.sum())},
        "day_curve": [{"slot": i, "label": cfg.cycle_label(i), "pairs": float(v)}
                      for i, v in enumerate(curve)],
        "splits": s.info, "holdout": holdout, "prior": prior, "champion": champion, "models": table,
        "comparison": {"method": "risk_conditioned_regression_v1", "calibration": fit_info,
                       "test": test_info, "columns": len(mt.TABLE_COLUMNS)},
        "threshold_sweep": test_sweep, "onset": test_onset, "duration": test_duration, "demand": test_demand,
        "backtest": folds, "trend": trend, "drift": drift, "segments": segments,
        "importance": sorted(({"feature": f, "value": float(v)}
                              for f, v in zip(FEATURES, importance)),
                             key=lambda r: -r["value"])[:15],
        "training": {"full_dataset": cfg.FULL_DATASET, "fast_in_memory": cfg.FAST_IN_MEMORY, "split_policy": "chronological_full_target_approx_80_10_10" if cfg.FULL_DATASET else "chronological_80_10_10", "train_batch": cfg.TRAIN_BATCH, "sgd_epochs": cfg.SGD_EPOCHS, "random_forest": random_forest, "iterations": cfg.ITERATIONS, "threads": cfg.THREADS, "seed": cfg.SEED,
                     "train_cap": s.info["train"]["rows"] if cfg.FULL_DATASET else cfg.TRAIN_CAP, "sampling_caps_applied": not cfg.FULL_DATASET, "eval_cap": max(s.info["test"]["rows"], s.info["calibration"]["rows"]) if cfg.FULL_DATASET else cfg.EVAL_CAP,
                     "features": len(FEATURES), "predict_batch": cfg.PREDICT_BATCH},
        "cities": sorted(map(int, cur.city_id.unique())),
        "categories": sorted(map(int, cur.first_category_id.unique())),
        "feature_names": FEATURE_NAMES, "stages": [*meta["stages"], *timer.rows],
    }
    # Time these previously unrecorded stages. Timer owns contiguous durations;
    # copy its complete journal only after the remaining work has finished.
    timer.add("Подготовка итогового отчёта", "сериализация модели и метрик",
              "модель, тестовые прогнозы, профили", "model.json и report",
              len(table))
    log.info("ML: операционная аналитика, 30 горизонтов и профиль восстановления")
    materialize_analytics(report, encoder=encode, classifier=model, onset=onset, duration=duration)
    timer.add("Операционная аналитика", "30 горизонтов + профиль восстановления",
              "месячный прогноз и обученные модели", "analytics_month.parquet; recovery_profile.json",
              len(s.planned))
    log.info("ML: сохранение полного CSV и публикация метрик")
    write_full_csv(report, folder / "model_metrics_full.csv")
    mt.write_forecast_csv(report, folder / "forecast_metrics.csv")
    timer.add("Экспорт метрик в CSV", f"сериализация {len(mt.TABLE_COLUMNS)} показателей",
              "Test, Selection, ресурсы моделей и Forecast", "model_metrics_full.csv и forecast_metrics.csv", len(table), kind="storage")
    if publish:
        count = publish_model_metrics(report)
        timer.add("Запись метрик в ClickHouse", "INSERT INTO ml_model_metrics",
                  "Test, Selection, Forecast, ресурсы моделей", f"{cfg.DATABASE}.ml_model_metrics",
                  count, kind="storage")
    report["stages"] = [*meta["stages"], *timer.rows]
    timer.probe.close()
    os.replace(pending_test, cfg.PROCESSED / "scored_test.parquet")
    atomic_json(cfg.ART / "report.json", report)
    if state is not None:
        (cfg.ART / "full_pending.json").unlink(missing_ok=True)
    return report



# ── Синтетический датасет для сквозной разработки ───────────────────────────
SHAPE = np.array([0.05, 0.02, 0.01, 0.01, 0.02, 0.1, 0.5, 0.8, 1.2, 1.5, 1.5, 1.3, 0.9, 0.7,
                  0.7, 1.0, 1.4, 1.8, 1.7, 1.2, 0.8, 0.5, 0.2, 0.1])


def generate_synthetic(stores: int = 24, products: int = 20, days: int = 278):
    """Возвращает pandas.DataFrame. Часть рядов короткая, как в настоящем датасете."""
    import pandas as pd

    rng = np.random.default_rng(cfg.SEED)
    dates = pd.date_range("2024-10-07", periods=days)
    city_weather = 12 + 10 * np.sin(2 * np.pi * (dates.dayofyear.to_numpy() - 110) / 365)
    store_scale = rng.lognormal(0, 0.35, stores)
    store_skill = rng.normal(0, 0.12, stores)       # насколько точно заказывает магазин
    product_scale = rng.lognormal(-0.4, 0.5, products)
    product_risk = rng.normal(0, 0.14, products)
    shape = SHAPE / SHAPE.sum()
    frames = []
    for store in range(stores):
        for product in range(products):
            start = 0 if rng.random() < 0.65 else int(rng.integers(0, days - 60))
            n = days - start
            day = dates[start:]
            weekend = (day.dayofweek >= 5).astype(float)
            promo = rng.random(n) < 0.15
            level = store_scale[store] * product_scale[product] * 60
            drift = np.cumsum(rng.normal(0, 0.03, n))
            mean = level * (1 + 0.3 * weekend) * (1 + 0.4 * promo) * np.exp(drift - drift.mean())
            demand = rng.poisson(mean[:, None] * shape) / 60.0
            # Заказ по вчерашнему уровню, без учёта акций и выходных.
            plan = np.r_[mean[0], mean[:-1]] / 60
            supply = plan * np.exp(0.17 + store_skill[store] + product_risk[product]
                                   + rng.normal(0, 0.18, n))
            # Цикл 6:00 → 6:00, затем обратно к календарным суткам.
            cycle = np.concatenate([demand[:, 6:], np.vstack([demand[1:, :6], demand[-1:, :6]])], 1)
            before = np.cumsum(cycle, 1) - cycle
            empty = before >= supply[:, None]
            sold = np.where(empty, 0, np.minimum(cycle, np.maximum(supply[:, None] - before, 0)))
            status = np.zeros((n, 24), int)
            sales = np.zeros((n, 24))
            status[:, 6:], sales[:, 6:] = empty[:, :18], sold[:, :18]
            status[1:, :6], sales[1:, :6] = empty[:-1, 18:], sold[:-1, 18:]
            sales = np.round(sales, 3)
            frames.append(pd.DataFrame({
                "city_id": store % 6, "store_id": store, "management_group_id": product % 3,
                "first_category_id": product % 5, "second_category_id": product % 10,
                "third_category_id": product, "product_id": 100 + product,
                "dt": day.strftime("%Y-%m-%d"), "sale_amount": sales.sum(1),
                "hours_sale": list(sales), "stock_hour6_22_cnt": status[:, 6:22].sum(1),
                "hours_stock_status": list(status), "discount": np.where(promo, 0.85, 1.0),
                "holiday_flag": 0, "activity_flag": promo.astype(int),
                "precpt": rng.exponential(1.5, n), "avg_humidity": rng.normal(70, 8, n),
                "avg_temperature": city_weather[start:] + rng.normal(0, 2, n),
                "avg_wind_level": rng.gamma(2, 1, n),
                "source_split": np.where(np.arange(n) < n - 7, "train", "eval"),
            }))
    return pd.concat(frames, ignore_index=True)


def write_synthetic(**kwargs) -> int:
    cfg.PROCESSED.mkdir(parents=True, exist_ok=True)
    data = generate_synthetic(**kwargs)
    data.to_parquet(cfg.PROCESSED / "synthetic.parquet", index=False, coerce_timestamps="us")
    return len(data)
