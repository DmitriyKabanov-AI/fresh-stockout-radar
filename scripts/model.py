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
import sys
from .storage import atomic_json, publish_predictions, publish_model_metrics
from .ml_metrics import confusion_extras, write_full_csv
from .ml_artifacts import write_parquet_tables
from sklearn import metrics as m



mt = sys.modules[__name__]

log = logging.getLogger("radar.model")
warnings.filterwarnings("ignore", message=".*does not have valid feature names.*")


# ── Хронологические выборки ─────────────────────────────────────────────────
# Горизонт добавляется только при ML-расчёте. Spark по-прежнему хранит
# базовые признаки на дату наблюдения, не размножая таблицу в 30 раз.
FEATURES = [*cfg.FEATURES, "horizon"]
NUMERIC = [*cfg.NUMERIC, "horizon"]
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
    """30 полностью наблюдаемых циклов до выбранной границы — Test; Train:Cal = 8:1.

    Границы Train/Calibration относятся к календарю доступности меток, а Test —
    к датам прогнозируемых событий. Selection является внутренней частью Cal.
    """
    last = latest - timedelta(days=complete_lag())
    origin = last - timedelta(days=MONTH_DAYS)
    available = (origin - first).days + 1
    cal_days = round(available / 9)
    if cal_days < 6 + 2 * complete_lag():
        raise ValueError("Недостаточно истории перед закрытым месяцем для независимой калибровки и выбора модели")
    cal_start = origin - timedelta(days=cal_days - 1)
    fit_end = cal_start + timedelta(days=cal_days // 2 - 1)
    return {
        "train": (first, cal_start - timedelta(days=1)),
        "calibration": (cal_start, fit_end),
        "selection": (fit_end + timedelta(days=1), origin),
        "test": (origin + timedelta(days=1), last),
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



def training_block(data: pl.LazyFrame, start: date, end: date, cap: int):
    # Один детерминированный горизонт на исторический ключ (25% H=1,
    # остальные H=1…30). Не раздуваем 7,9 млн строк в 238 млн.
    lag = complete_lag()
    candidates = data.filter(pl.col("dt").is_between(start - timedelta(days=MONTH_DAYS),
                                                      end - timedelta(days=lag + 1)))
    min_h = pl.max_horizontal(pl.lit(1), (pl.lit(start) - pl.col("dt")).dt.total_days())
    max_h = pl.min_horizontal(pl.lit(MONTH_DAYS), (pl.lit(end) - pl.col("dt")).dt.total_days() - lag)
    candidates = candidates.filter(max_h >= min_h)
    key = pl.struct("store_id", "product_id", "dt").hash(cfg.SEED)
    candidates = candidates.select("dt", *cfg.FEATURES).with_columns(
        pl.when((key % 4 == 0) & (min_h == 1)).then(1)
        .otherwise(min_h + (key // 4 % (max_h - min_h + 1).cast(pl.UInt64)).cast(pl.Int32))
        .cast(pl.Int32).alias("horizon"))
    # Для обучения/калибровки нужны только бинарная метка, время и длительность.
    # Массивы почасового факта читаются лишь при финальной проверке.
    part = calendar(candidates).join(
        labels(data, end, start).select("store_id", "product_id", "target_date", "label_end",
                                        "target_any", "target_onset", "target_hours"),
        on=["store_id", "product_id", "target_date"], how="inner")
    return _sample(part, cap, [*BASE_COLUMNS, "label_end", "target_any", "target_onset", "target_hours"])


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
    return grid.lazy().join(
        labels(data, end), on=["store_id", "product_id", "target_date"], how="inner"
    ).sort("plan_index").collect().to_pandas()


def describe_split(frame, start, end, available):
    return {"start": str(start), "end": str(end), "rows": len(frame),
            "rows_available": available, "prevalence": float(frame.target_any.mean())}


def evaluation_date(meta: dict, asof: str | None = None) -> date:
    # --asof означает последний доступный календарный день для проверки.
    # FORECAST_END задаёт последнюю календарную дату теста.
    if asof is None and meta.get("source") == "real" and cfg.FORECAST_END:
        latest = date.fromisoformat(cfg.FORECAST_END) + timedelta(days=complete_lag())
    else:
        latest = date.fromisoformat(asof or meta["date_max"])
    if latest > date.fromisoformat(meta["date_max"]):
        raise ValueError("Конец теста выходит за последнюю известную дату")
    return latest


def load_splits(meta: dict, asof: str | None = None) -> Splits:
    latest = evaluation_date(meta, asof)
    data = _scan()
    if not {"observed_status", "observed_sales"}.issubset(data.collect_schema().names()):
        raise RuntimeError("Нужны признаки версии 3. Повторите prepare.")
    blocks = plan_blocks(date.fromisoformat(meta["date_min"]), latest)
    out, info = {}, {}
    for name in ("train", "calibration", "selection"):
        start, end = blocks[name]
        cap = cfg.TRAIN_CAP if name == "train" else max(1, cfg.EVAL_CAP // 2)
        log.info("ML: подготовка %s (%s — %s), cap=%s", name, start, end, f"{cap:,}")
        out[name], total = training_block(data, start, end, cap)
        log.info("ML: %s готово: %s из %s строк", name, f"{len(out[name]):,}", f"{total:,}")
        info[name] = describe_split(out[name], start, end, total)
    # Отдельная внутренняя часть Cal нужна для выбора модели после Platt.
    # Снаружи остаются ровно три этапа.
    fit, sel = info["calibration"], info.pop("selection")
    combined = pd.concat([out["calibration"], out["selection"]], ignore_index=True)
    info["calibration"] = describe_split(combined, blocks["calibration"][0], blocks["selection"][1],
                                         fit["rows_available"] + sel["rows_available"])
    start, end = blocks["test"]
    origin = start - timedelta(days=1)
    log.info("ML: прогнозная сетка от %s на %s дней", origin, MONTH_DAYS)
    grid = forecast_grid(data, origin)
    planned = grid.to_pandas()
    log.info("ML: прогнозная сетка — %s строк", f"{len(planned):,}")
    current = planned[planned.horizon == 1].copy().reset_index(drop=True)
    return Splits(**out, current=current, planned=planned, grid=grid, asof=origin, latest=latest, info=info,
                  calibration_parts={"fit": fit, "selection": sel})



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
        self.m = CatBoostClassifier(
            iterations=cfg.ITERATIONS, depth=7, learning_rate=0.08, random_seed=cfg.SEED,
            thread_count=cfg.THREADS, max_ctr_complexity=1, verbose=False,
            allow_writing_files=False).fit(x, y, cat_features=cfg.IDS)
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
            force_row_wise=True, verbose=-1).fit(x, y, categorical_feature=cfg.IDS)
        return self

    def raw(self, x):
        return self.m.predict_proba(x)[:, 1]

    def contributions(self, x):
        return self.m.booster_.predict(x, pred_contrib=True)[:, :-1]

    def save(self, folder: Path) -> Path:
        path = folder / FILES["lightgbm"]
        self.m.booster_.save_model(str(path))
        return path


class XGBoostModel:
    name, family, key = "XGBoost", "gbdt", "xgboost"

    def fit(self, x, y):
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
        self.prep = ColumnTransformer([
            ("num", make_pipeline(SimpleImputer(strategy="median"), StandardScaler()),
             self.numeric),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False,
                                  dtype=np.float32), self.onehot)])
        z = self.prep.fit_transform(x).astype("float32")
        self.center = z.mean(0)
        self.m = LogisticRegression(max_iter=400, C=0.5, random_state=cfg.SEED).fit(z, y)
        return self

    def raw(self, x):
        return self.m.predict_proba(self.prep.transform(x).astype("float32"))[:, 1]

    def contributions(self, x):
        z = (self.prep.transform(x) - self.center) * self.m.coef_[0]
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


from .model_candidates import EXTRA_MODELS, EXTRA_FILES
MODELS.update(EXTRA_MODELS)
FILES.update(EXTRA_FILES)


class Platt:
    """Калибровка: логистическая регрессия на логите сырой вероятности."""

    @staticmethod
    def logit(p):
        p = np.clip(p, 1e-6, 1 - 1e-6)
        return np.log(p / (1 - p)).reshape(-1, 1)

    def fit(self, p, y):
        from sklearn.linear_model import LogisticRegression
        self.m = LogisticRegression(C=1e6).fit(self.logit(p), y)
        return self

    def __call__(self, p):
        return self.m.predict_proba(self.logit(p))[:, 1].astype(float)

    def params(self):
        return {"coef": float(self.m.coef_[0, 0]), "intercept": float(self.m.intercept_[0])}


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
        out[:, self.classes] = self.m.predict_proba(x[NUMERIC])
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
            verbose=False, allow_writing_files=False, allow_const_label=True).fit(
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
        from xgboost import XGBClassifier, XGBRFClassifier
        klass = XGBRFClassifier if key == "random_forest" else XGBClassifier
        instance.m = klass(n_jobs=cfg.THREADS)
        instance.m.load_model(str(folder / FILES[key]))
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
    if (meta["features"] != FEATURES or meta["target_window"] != cfg.TARGET_WINDOW
            or meta.get("feature_window_version") != cfg.FEATURE_WINDOW_VERSION):
        raise ValueError("Конфигурация признаков или TARGET_WINDOW не совпадает с сохранённой моделью")
    origin = date.fromisoformat(report["holdout"]["origin"])
    days = int(report["holdout"]["days"])
    if encoder is None:
        encoder = Encoder.__new__(Encoder)
        encoder.vocab = {k: np.asarray(v) for k, v in meta["vocabulary"].items()}
    if classifier is None:
        classifier = restore_explainer(folder, report["champion"])
    if onset is None:
        onset = OnsetModel()
        onset.m = CatBoostClassifier(thread_count=cfg.THREADS)
        onset.m.load_model(str(folder / "onset.cbm"))
        onset.classes = np.asarray(onset.m.classes_, int).ravel()
    if duration is None:
        duration = CatBoostRegressor(thread_count=cfg.THREADS)
        duration.load_model(str(folder / "duration.cbm"))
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

    def add(self, stage, expression, inputs, output, rows=None, kind="ml") -> float:
        now = time.perf_counter()
        seconds = round(now - self._t, 3)
        self._t = now
        self.rows.append({"stage": stage, "kind": kind, "expression": expression,
                          "inputs": inputs, "output": output, "rows": rows, "seconds": seconds})
        log.info("%s: %.1f с", stage, seconds)
        return seconds


def backtest(meta: dict, champion: str, first_test: date) -> list[dict]:
    """Дополнительные фиксированные исторические окна целиком до закрытого месяца."""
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
        tr, _ = training_block(data, orig, cut, max(1, cfg.TRAIN_CAP // 2))
        te = matched_labels(data, forecast_grid(data, cut, days), end + timedelta(days=lag))
        if te.empty or tr.target_any.nunique() < 2:
            continue
        enc = Encoder(tr)
        y = te.target_any.to_numpy(int)
        p = MODELS[champion]().fit(enc(tr), tr.target_any.to_numpy(int)).raw(enc(te))
        score = mt.classification(y, p, mt.cost_threshold(cfg.COST_FP, cfg.COST_FN),
                                  float(tr.target_any.mean()), cfg.COST_FP, cfg.COST_FN)
        rows.append({"train_end": str(cut), "start": str(start), "end": str(end), "n": len(te),
                     "prevalence": float(y.mean()), "roc_auc": score["roc_auc"],
                     "average_precision": score["average_precision"], "brier_score": score["brier_score"]})
    return rows


def run(meta: dict, asof: str | None = None, publish: bool = True,
        random_forest: bool | None = None) -> dict:
    if random_forest is None:
        random_forest = cfg.INCLUDE_RANDOM_FOREST
    timer = Timer()
    log.info("ML: подготовка выборок, cap Train=%s, Eval=%s, threads=%s, iterations=%s", f"{cfg.TRAIN_CAP:,}", f"{cfg.EVAL_CAP:,}", cfg.THREADS, cfg.ITERATIONS)
    s = load_splits(meta, asof)
    timer.add("Хронологические выборки", "Train:Calibration = 8:1 до границы; Test = 30 дней",
              "processed/features", "Train, Calibration (fit + selection), закрытый месяц",
              sum(v["rows"] for v in s.info.values()))
    y = {k: getattr(s, k).target_any.to_numpy(int)
         for k in ("train", "calibration", "selection")}
    if any(len(np.unique(v)) < 2 for v in y.values()):
        raise ValueError("В Train и двух частях Calibration нужны оба класса.")
    log.info("ML: кодирование признаков Train, Calibration, Selection и сетки")
    encode = Encoder(s.train)
    x = {k: encode(getattr(s, k)) for k in (*y, "current", "planned")}
    prior = float(y["train"].mean())
    threshold = mt.cost_threshold(cfg.COST_FP, cfg.COST_FN)

    def score(labels, p):
        return mt.classification(labels, p, threshold, prior, cfg.COST_FP, cfg.COST_FN)

    run_id = uuid.uuid4().hex
    folder = cfg.ART / run_id
    folder.mkdir(parents=True)
    calibrators, planned_p, test_p, table = {}, {}, {}, []
    fitted_keys = []
    best_model, best_key, best_cost = None, None, float("inf")
    candidates = [(k, cls) for k, cls in MODELS.items() if k != "random_forest" or random_forest]
    # Fit/calibrate/infer one candidate at a time; keep only the current
    # selection leader in RAM. All model weights remain on disk. Test labels
    # are not accessed until *every* candidate has predicted the full grid.
    for index, (key, cls) in enumerate(candidates, 1):
        log.info("ML [%d/%d] %s: начало fit (%s строк)", index, len(candidates), cls.name, f"{len(y['train']):,}")
        started = time.perf_counter()
        item = cls().fit(x["train"], y["train"])
        train_seconds = time.perf_counter() - started
        log.info("ML [%d/%d] %s: fit %.1f с; Platt, Selection и сохранение", index, len(candidates), cls.name, train_seconds)
        calibrator = Platt().fit(item.raw(x["calibration"]), y["calibration"])
        calibrators[key] = calibrator
        size = item.save(folder).stat().st_size
        validation = score(y["selection"], calibrator(item.raw(x["selection"])))
        row = {"key": key, "name": cls.name, "kind": "model",
               "validation": validation, "train_seconds": round(train_seconds, 2), "size_bytes": size}
        fitted_keys.append(key)
        table.append(row)
        timer.add(f"Обучение, {cls.name}", "σ(a · logit(f(x, h)) + b), калибровка Платта",
                  f"{len(FEATURES)} признаков", FILES[key], len(y["train"]))
        if validation["cost_per_1000"] < best_cost:
            best_model, best_key, best_cost = item, key, validation["cost_per_1000"]
        log.info("ML [%d/%d] %s: inference %s строк, Selection Cost=%.4f", index, len(candidates),
                 cls.name, f"{len(x['planned']):,}", validation["cost_per_1000"])
        started = last_log = time.perf_counter()
        planned_p[key] = np.empty(len(x["planned"]), dtype=float)
        for start in range(0, len(x["planned"]), cfg.PREDICT_BATCH):
            end = min(start + cfg.PREDICT_BATCH, len(x["planned"]))
            planned_p[key][start:end] = calibrator(item.raw(x["planned"].iloc[start:end]))
            now = time.perf_counter()
            if now - last_log >= 30 or end == len(x["planned"]):
                log.info("ML %s inference: %s/%s (%.1f%%)", cls.name, f"{end:,}", f"{len(x['planned']):,}",
                         100*end/len(x["planned"]))
                last_log = now
        row["inference_ms_per_1000"] = (time.perf_counter() - started) * 1_000_000 / len(x["planned"])
        timer.add(f"Инференс, {cls.name}", "predict + Platt; без чтения Test", "прогнозная сетка",
                  "вероятности", len(x["planned"]))
        del item
        gc.collect()
    for key, (name, fn) in BASELINES.items():
        table.append({"key": key, "name": name, "kind": "baseline",
                      "validation": score(y["selection"], fn(s.selection)),
                      "train_seconds": None, "size_bytes": None, "inference_ms_per_1000": None})
        planned_p[key] = fn(s.planned)
    champion = best_key
    model, platt = best_model, calibrators[champion]
    log.info("ML: champion=%s (выбран на Selection); присоединение независимого Test", champion)
    # Отложенный факт читается только после формирования полного набора
    # прогнозов ВСЕХ моделей и фиксации champion. Никакого переобучения.
    test_start = s.asof + timedelta(days=1)
    test_end = s.asof + timedelta(days=MONTH_DAYS)
    s.test = matched_labels(_scan(), s.grid, s.latest)
    if s.test.empty:
        raise ValueError("В закрытом месяце нет сравнимых прогнозов и факта")
    s.info["test"] = describe_split(s.test, test_start, test_end, len(s.planned))
    y["test"] = s.test.target_any.to_numpy(int)
    matched = s.test.plan_index.to_numpy(int)
    x["test"] = x["planned"].iloc[matched].reset_index(drop=True)
    for r in table:
        key = r["key"]
        log.info("ML Test: метрики %s", r["name"])
        test_p[key] = planned_p[key][matched]
        r["metrics"] = score(y["test"], test_p[key])
        r["curves"] = mt.curves(y["test"], test_p[key]) if r["kind"] == "model" and len(np.unique(y["test"])) == 2 else None
    reference = next(r for r in table if r["key"] == "never")["metrics"]["cost_per_1000"]
    for r in table:
        r["champion"] = r["key"] == champion
        r["cost_delta"] = (r["metrics"]["cost_per_1000"] / reference - 1) if reference else None
    table.sort(key=lambda r: r["metrics"]["cost_per_1000"])
    p = test_p[champion]

    log.info("ML: запись scored_test.parquet и месячной сетки прогнозов")
    scored = pl.DataFrame({"store_id": s.test.store_id, "product_id": s.test.product_id,
                           "dt": s.test.dt, "target_date": s.test.target_date,
                           "horizon": s.test.horizon, "y": y["test"]})
    write_parquet_tables(cfg.PROCESSED / "scored_test.parquet", (
        scored.with_columns(pl.lit(run_id).alias("run_id"), pl.lit(k).alias("model"),
                            pl.Series("p", v.astype(float, copy=False)), pl.lit(threshold).alias("threshold")).to_arrow()
        for k, v in test_p.items()))
    # Храним вероятности даже для неизвестного факта. Отсутствие наблюдения = null.
    actuals = pl.DataFrame({"plan_index": pl.Series(matched, dtype=pl.UInt32), "y": y["test"]})
    grid = s.grid.select("plan_index", "store_id", "product_id", "city_id", "first_category_id",
                         "dt", "target_date", "horizon").join(actuals, on="plan_index", how="left")
    # join сохраняется по индексу, вероятность всегда соответствует своей строке.
    grid = grid.sort("plan_index")
    month_path = folder / "month_forecasts.parquet"
    write_parquet_tables(month_path, (
        grid.with_columns(pl.lit(key).alias("model"), pl.Series("p", values)).to_arrow()
        for key, values in planned_p.items()))
    days_by_model = {}
    ix_all = s.planned.groupby("horizon").indices
    ix_matched = s.test.groupby("horizon").indices
    for key, values in planned_p.items():
        daily = []
        for h in range(1, MONTH_DAYS+1):
            all_ix = ix_all[h]
            ix = ix_matched.get(h, np.array([], dtype=int))
            probs, actual = test_p[key][ix], y["test"][ix]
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
        days_by_model[key] = daily
    holdout = {"origin": str(s.asof), "first": str(test_start), "last": str(test_end),
               "latest_observed": str(meta["date_max"]), "evaluation_through": str(s.latest), "days": MONTH_DAYS,
               "method": "direct_multi_horizon", "planned": len(s.planned),
               "evaluated": len(s.test), "pairs_at_origin": len(s.current),
               "calibration_parts": s.calibration_parts, "daily_by_model": days_by_model}
    timer.add("Оценка на закрытом месяце", "(FP · c_fp + FN · c_fn) · 1000 / n",
              "30 горизонтов от одной даты + скрытый факт", "scored_test.parquet; month_forecasts.parquet",
              len(p) * len(test_p))

    log.info("ML: обучение дополнительных моделей начала и длительности дефицита")
    # Час начала и длительность — только по случаям дефицита.
    pos = y["train"] == 1
    cap = np.flatnonzero(pos)[:: max(1, pos.sum() // 250_000)]
    onset = OnsetModel().fit(x["train"].iloc[cap], s.train.target_onset.to_numpy()[cap].astype(int))
    onset.m.save_model(str(folder / "onset.cbm"))
    dist_test = onset.distribution(x["test"])
    hit = y["test"] == 1
    actual = s.test.target_onset.to_numpy()[hit].astype(int)
    guess = onset.median(dist_test)[hit]
    typical = int(np.median(s.train.target_onset.to_numpy()[cap]))

    def onset_score(pred):
        error = np.abs(pred - actual)
        return {"mae": float(error.mean()) if len(error) else None,
                "within_1h": float((error <= 1).mean()) if len(error) else None,
                "n": int(hit.sum())}

    timer.add("Час начала дефицита", "медиана P(час | дефицит), 24 класса",
              "строки с дефицитом", "onset.cbm", len(cap))
    duration = fit_duration(x["train"].iloc[cap], s.train.target_hours.to_numpy(float)[cap])
    duration.save_model(str(folder / "duration.cbm"))
    n_open = len(cfg.forecast_hours())
    hours_test = p * np.clip(duration.predict(x["test"]), 0, n_open)
    timer.add("Длительность дефицита", "p · E[часы | дефицит]", "строки с дефицитом",
              "duration.cbm", len(cap))

    # Оценка профиля спроса там, где товар был на полке и спрос виден.
    profile = np.stack(s.test.profile.to_numpy()).astype(float)
    observed = np.stack(s.test.target_hour_sales.to_numpy()).astype(float)
    available = np.stack(s.test.target_status.to_numpy()) == 0

    log.info("ML: исторический backtest")
    folds = backtest(meta, champion, date.fromisoformat(s.info["test"]["start"]))
    timer.add("Скользящая проверка", "обучение до окна, оценка на следующих днях",
              "processed/features", f"{len(folds)} окна", sum(f["n"] for f in folds))

    trend = [{"date": row["date"], "n": row["n"],
              "actual": row["actual"] / row["n"] if row["n"] else None,
              "predicted": row["matched_expected"] / row["n"] if row["n"] else None,
              "cost_per_1000": row["cost_per_1000"]} for row in days_by_model[champion]]
    sample = s.train.sample(min(len(s.train), 50_000), random_state=cfg.SEED)
    monitored = ["sales_today", "oos_today", "available_rate7", "sales_mean7", "oos_rate28"]
    # Сдвиг признаков измеряется на действительно доступном исходном снимке,
    # а не на факте внутри закрытого месяца.
    drift = [{"date": str(s.asof), **{f: mt.psi(sample[f], s.current[f]) for f in monitored}}]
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
        "vocabulary": {k: v.tolist() for k, v in encode.vocab.items()}})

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
        "threshold_sweep": mt.sweep(y["test"], p),
        "onset": {"model": onset_score(guess),
                  "baseline": {**onset_score(np.full(len(actual), typical)),
                               "label": cfg.cycle_label(typical)}},
        "duration": {"model": mt.regression(s.test.target_hours, hours_test),
                     "baseline": mt.regression(s.test.target_hours, s.test.oos_mean7)},
        "demand": mt.regression(observed[available], profile[available]),
        "backtest": folds, "trend": trend, "drift": drift, "segments": segments,
        "importance": sorted(({"feature": f, "value": float(v)}
                              for f, v in zip(FEATURES, importance)),
                             key=lambda r: -r["value"])[:15],
        "training": {"random_forest": random_forest, "iterations": cfg.ITERATIONS, "threads": cfg.THREADS, "seed": cfg.SEED,
                     "train_cap": cfg.TRAIN_CAP, "eval_cap": cfg.EVAL_CAP,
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
    timer.add("Экспорт метрик в CSV", "сериализация 39 показателей",
              "Test, Selection, ресурсы моделей", "model_metrics_full.csv", len(table), kind="storage")
    if publish:
        count = publish_model_metrics(report)
        timer.add("Запись метрик в ClickHouse", "INSERT INTO ml_model_metrics",
                  "Test, Selection, ресурсы моделей", f"{cfg.DATABASE}.ml_model_metrics",
                  count, kind="storage")
    report["stages"] = [*meta["stages"], *timer.rows]
    atomic_json(cfg.ART / "report.json", report)
    return report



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
    if len(y) == 0:
        return {"mae": None, "rmse": None, "bias": None, "wape": None, "n": 0}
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
