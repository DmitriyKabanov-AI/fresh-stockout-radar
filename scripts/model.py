"""Обучение и сравнение моделей, выбор рабочей модели, прогноз цикла пополнения."""
from __future__ import annotations

import logging
import time
import uuid
import warnings
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from . import config as cfg
from . import metrics as mt
from .storage import atomic_json, publish_predictions

log = logging.getLogger("radar.model")
warnings.filterwarnings("ignore", message=".*does not have valid feature names.*")


# ── Хронологические выборки ─────────────────────────────────────────────────
@dataclass
class Splits:
    train: pd.DataFrame
    calibration: pd.DataFrame
    validation: pd.DataFrame
    test: pd.DataFrame
    current: pd.DataFrame
    asof: date
    info: dict = field(default_factory=dict)


def _scan() -> pl.LazyFrame:
    return pl.scan_parquet(cfg.PROCESSED / "features" / "**" / "*.parquet",
                           hive_partitioning=True)


def _sample(frame: pl.LazyFrame, cap: int, columns: list[str]) -> tuple[pd.DataFrame, int]:
    """Детерминированная выборка по хешу ключа: повторный запуск берёт те же строки."""
    total = frame.select(pl.len()).collect().item()
    if not total:
        raise ValueError("Пустая хронологическая выборка")
    if total > cap:
        limit = int(cap / total * 2**32)
        key = pl.struct("store_id", "product_id", "dt").hash(cfg.SEED) % 2**32
        frame = frame.filter(key < limit)
    data = frame.select(columns).sort("dt", "store_id", "product_id").collect()
    return data.to_pandas(), total


def plan_blocks(first: date, asof: date) -> dict[str, tuple[date, date]]:
    """Блоки по дню прогноза t, от свежих к старым.

    Метка строки t известна к label_end. В предыдущий блок попадают только строки
    с label_end ≤ первого дня следующего, поэтому модель не видит будущих меток.
    """
    lag = 2 if cfg.TARGET_WINDOW == "cycle" else 1
    last = asof - timedelta(days=lag)
    span = (last - first).days + 1
    days = min(cfg.HOLDOUT_DAYS, span // 8)
    if days < 7:
        raise ValueError(f"История {span} дней: для проверки по времени нужно не менее 56")
    blocks, end = {}, last
    for name in ("test", "validation", "calibration"):
        start = end - timedelta(days=days - 1)
        blocks[name] = (start, end)
        end = start - timedelta(days=lag)
    blocks["train"] = (first, end)
    return blocks


def load_splits(meta: dict, asof: str | None = None) -> Splits:
    day = date.fromisoformat(asof or meta["asof"])
    data = _scan()
    labeled = data.filter(pl.col("target_any").is_not_null() & (pl.col("label_end") <= day))
    blocks = plan_blocks(date.fromisoformat(meta["date_min"]), day)
    target = ["target_any", "target_onset", "target_hours"]
    base = ["dt", "target_date", *cfg.FEATURES, *target]
    full = [*base, "profile", "target_status", "target_hour_sales"]
    out, info = {}, {}
    for name, (start, end) in blocks.items():
        part = labeled.filter(pl.col("dt").is_between(start, end))
        cap = cfg.TRAIN_CAP if name == "train" else cfg.EVAL_CAP
        out[name], total = _sample(part, cap, full if name == "test" else base)
        info[name] = {"start": str(start), "end": str(end), "rows": len(out[name]),
                      "rows_available": total,
                      "prevalence": float(out[name].target_any.mean())}
    current = (data.filter(pl.col("dt") == day)
               .select("dt", "target_date", *cfg.FEATURES, "profile")
               .sort("store_id", "product_id").collect().to_pandas())
    if current.empty:
        raise ValueError(f"Нет данных за {day}")
    return Splits(**out, current=current, asof=day, info=info)


# ── Модели ──────────────────────────────────────────────────────────────────
class Encoder:
    """Словарь ID строится только по обучению; новый ID получает код −1."""

    def __init__(self, train: pd.DataFrame) -> None:
        self.vocab = {c: np.sort(train[c].unique()) for c in cfg.IDS}

    def __call__(self, d: pd.DataFrame) -> pd.DataFrame:
        x = d[cfg.FEATURES].copy()
        for c, vocab in self.vocab.items():
            values = x[c].to_numpy()
            pos = np.clip(np.searchsorted(vocab, values), 0, len(vocab) - 1)
            x[c] = np.where(vocab[pos] == values, pos, -1).astype("int32")
        for c in cfg.NUMERIC:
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

        self.numeric = [c for c in cfg.NUMERIC if c not in self.onehot]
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
        out = np.zeros((len(x), len(cfg.FEATURES)))
        for j, name in enumerate(names):
            column = name.split("__", 1)[1]
            if name.startswith("cat__"):
                column = column.rsplit("_", 1)[0]
            out[:, cfg.FEATURES.index(column)] += z[:, j]
        return out

    def save(self, folder: Path) -> Path:
        import joblib
        path = folder / FILES["logreg"]
        joblib.dump({"prep": self.prep, "model": self.m}, path)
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
            verbose=False, allow_writing_files=False).fit(x[cfg.NUMERIC], slots)
        self.classes = np.asarray(self.m.classes_, int).ravel()
        return self

    def distribution(self, x):
        out = np.zeros((len(x), cfg.ONSET_SLOTS))
        out[:, self.classes] = self.m.predict_proba(x[cfg.NUMERIC])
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
    """Ожидаемый недопроданный спрос по часам торговли.

    Вероятность пустой полки в час h растёт как p · P(начало ≤ h); уровень
    приводится к прогнозу длительности.
    """
    shape = p[:, None] * np.cumsum(dist, 1)[:, :len(cfg.OPEN_HOURS)]
    total = np.maximum(shape.sum(1, keepdims=True), 1e-9)
    empty = np.minimum(shape * (expected_hours[:, None] / total), 1)
    return profile * empty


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
    """Скользящая проверка: модель заново учится только на прошлом каждого окна."""
    lag = timedelta(days=2 if cfg.TARGET_WINDOW == "cycle" else 1)
    first = date.fromisoformat(meta["date_min"])
    days = min(cfg.HOLDOUT_DAYS, (first_test - first).days // 6)
    data = _scan().filter(pl.col("target_any").is_not_null())
    columns = ["dt", *cfg.FEATURES, "target_any"]
    rows = []
    for k in range(cfg.BACKTEST_FOLDS, 0, -1):
        start = first_test - timedelta(days=days * k)
        end = start + timedelta(days=days - 1)
        cut = start - lag
        if (cut - first).days < 3 * days:
            continue
        # Метки последних дней окна не должны заходить в тестовый блок.
        tr, _ = _sample(data.filter(pl.col("dt") <= cut), cfg.TRAIN_CAP // 2, columns)
        te, _ = _sample(data.filter(pl.col("dt").is_between(start, end)
                                    & (pl.col("label_end") <= first_test)),
                        cfg.EVAL_CAP // 2, columns)
        enc = Encoder(tr)
        y = te.target_any.to_numpy(int)
        p = MODELS[champion]().fit(enc(tr), tr.target_any.to_numpy(int)).raw(enc(te))
        from sklearn import metrics as sk
        rows.append({"train_end": str(cut), "start": str(start), "end": str(end), "n": len(te),
                     "prevalence": float(y.mean()), "roc_auc": float(sk.roc_auc_score(y, p)),
                     "average_precision": float(sk.average_precision_score(y, p)),
                     "brier_score": float(np.mean((p - y) ** 2))})
    return rows


def run(meta: dict, asof: str | None = None, publish: bool = True,
        random_forest: bool | None = None) -> dict:
    if random_forest is None:
        random_forest = cfg.INCLUDE_RANDOM_FOREST
    timer = Timer()
    s = load_splits(meta, asof)
    timer.add("Хронологические выборки", "label_end(блок) ≤ начало следующего блока",
              "processed/features", "обучение, калибровка, выбор, тест",
              sum(v["rows"] for v in s.info.values()))
    y = {k: getattr(s, k).target_any.to_numpy(int)
         for k in ("train", "calibration", "validation", "test")}
    if any(len(np.unique(v)) < 2 for v in y.values()):
        raise ValueError("В каждой выборке нужны оба класса. Проверьте TARGET_WINDOW.")
    encode = Encoder(s.train)
    x = {k: encode(getattr(s, k)) for k in (*y, "current")}
    prior = float(y["train"].mean())
    threshold = mt.cost_threshold(cfg.COST_FP, cfg.COST_FN)

    def score(labels, p):
        return mt.classification(labels, p, threshold, prior, cfg.COST_FP, cfg.COST_FN)

    run_id = uuid.uuid4().hex
    folder = cfg.ART / run_id
    folder.mkdir(parents=True)
    fitted, calibrators, test_p, table = {}, {}, {}, []
    for key, cls in MODELS.items():
        if key == "random_forest" and not random_forest:
            continue
        started = time.perf_counter()
        model = cls().fit(x["train"], y["train"])
        train_seconds = time.perf_counter() - started
        platt = Platt().fit(model.raw(x["calibration"]), y["calibration"])
        fitted[key], calibrators[key] = model, platt
        test_p[key] = platt(model.raw(x["test"]))
        size = model.save(folder).stat().st_size
        table.append({"key": key, "name": cls.name, "kind": "model",
                      "validation": score(y["validation"], platt(model.raw(x["validation"]))),
                      "metrics": score(y["test"], test_p[key]),
                      "curves": mt.curves(y["test"], test_p[key]),
                      "train_seconds": round(train_seconds, 2), "size_bytes": size})
        timer.add(f"Обучение, {cls.name}", "σ(a · logit(f(x)) + b), калибровка Платта",
                  f"{len(cfg.FEATURES)} признаков", FILES[key], len(y["train"]))
    for key, (name, fn) in BASELINES.items():
        test_p[key] = fn(s.test)
        table.append({"key": key, "name": name, "kind": "baseline",
                      "validation": score(y["validation"], fn(s.validation)),
                      "metrics": score(y["test"], test_p[key]), "curves": None,
                      "train_seconds": None, "size_bytes": None})
    # Рабочая модель выбирается на отдельном блоке. Тест в выборе не участвует.
    champion = min((r for r in table if r["kind"] == "model"),
                   key=lambda r: r["validation"]["cost_per_1000"])["key"]
    reference = next(r for r in table if r["key"] == "never")["metrics"]["cost_per_1000"]
    for r in table:
        r["champion"] = r["key"] == champion
        r["cost_delta"] = (r["metrics"]["cost_per_1000"] / reference - 1) if reference else None
    table.sort(key=lambda r: r["metrics"]["cost_per_1000"])
    model, platt = fitted[champion], calibrators[champion]
    p = test_p[champion]

    pl.concat([pl.DataFrame({"run_id": [run_id] * len(p), "model": [k] * len(p),
                             "store_id": s.test.store_id, "product_id": s.test.product_id,
                             "dt": s.test.dt, "y": y["test"], "p": v.astype(float),
                             "threshold": [threshold] * len(p)})
               for k, v in test_p.items()]).write_parquet(cfg.PROCESSED / "scored_test.parquet")
    timer.add("Оценка на тесте", "(FP · c_fp + FN · c_fn) · 1000 / n",
              "вероятности на тесте", "processed/scored_test", len(p) * len(test_p))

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
        return {"mae": float(error.mean()), "within_1h": float((error <= 1).mean()),
                "n": int(hit.sum())}

    timer.add("Час начала дефицита", "медиана P(час | дефицит), 24 класса",
              "строки с дефицитом", "onset.cbm", len(cap))
    duration = fit_duration(x["train"].iloc[cap], s.train.target_hours.to_numpy(float)[cap])
    duration.save_model(str(folder / "duration.cbm"))
    n_open = len(cfg.OPEN_HOURS)
    hours_test = p * np.clip(duration.predict(x["test"]), 0, n_open)
    timer.add("Длительность дефицита", "p · E[часы | дефицит]", "строки с дефицитом",
              "duration.cbm", len(cap))

    # Оценка профиля спроса там, где товар был на полке и спрос виден.
    profile = np.stack(s.test.profile.to_numpy()).astype(float)
    observed = np.stack(s.test.target_hour_sales.to_numpy()).astype(float)
    available = np.stack(s.test.target_status.to_numpy()) == 0

    folds = backtest(meta, champion, date.fromisoformat(s.info["test"]["start"]))
    timer.add("Скользящая проверка", "обучение до окна, оценка на следующих днях",
              "processed/features", f"{len(folds)} окна", sum(f["n"] for f in folds))

    trend, drift = [], []
    sample = s.train.sample(min(len(s.train), 50_000), random_state=cfg.SEED)
    monitored = ["sales_today", "oos_today", "available_rate7", "sales_mean7", "oos_rate28"]
    for day, ix in sorted(s.test.groupby("target_date").indices.items()):
        c = mt.confusion(y["test"][ix], p[ix], threshold)
        trend.append({"date": str(day)[:10], "n": len(ix), "actual": float(y["test"][ix].mean()),
                      "predicted": float(p[ix].mean()),
                      "cost_per_1000": (c["fp"] * cfg.COST_FP + c["fn"] * cfg.COST_FN)
                      * 1000 / len(ix)})
        part = s.test.iloc[ix]
        drift.append({"date": str(day)[:10],
                      **{f: mt.psi(sample[f], part[f]) for f in monitored}})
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

    # Прогноз следующего цикла для всех пар.
    cur = s.current
    cp = platt(model.raw(x["current"]))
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
            "factors": [cfg.FEATURES[j] for j in top[i]],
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
        "run_id": run_id, "files": {k: FILES[k] for k in fitted},
        "champion": champion, "features": cfg.FEATURES, "threshold": threshold,
        "target_window": cfg.TARGET_WINDOW, "dataset": meta["dataset"],
        "revision": meta["revision"], "splits": s.info,
        "calibration": {k: v.params() for k, v in calibrators.items()},
        "vocabulary": {k: v.tolist() for k, v in encode.vocab.items()}})

    curve = (cp[:, None] * np.cumsum(dist, 1)).sum(0)
    report = {
        "schema_version": cfg.SCHEMA_VERSION, "run_id": run_id, "source": meta["source"],
        "dataset": meta["dataset"], "revision": meta["revision"],
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "asof": str(s.asof), "target_date": rows[0]["target_date"],
        "target_window": cfg.TARGET_WINDOW, "warehouse": publish,
        "cost": {"fp": cfg.COST_FP, "fn": cfg.COST_FN, "threshold": threshold},
        "summary": {
            "pairs": len(rows), "stores": int(cur.store_id.nunique()),
            "products": int(cur.product_id.nunique()), "cities": int(cur.city_id.nunique()),
            "alerts": int((cp >= threshold).sum()), "expected_stockouts": float(cp.sum()),
            "expected_hours": float(hours.sum()), "lost_demand": float(lost.sum()),
            "demand": float(demand.sum())},
        "day_curve": [{"slot": i, "label": cfg.cycle_label(i), "pairs": float(v)}
                      for i, v in enumerate(curve)],
        "splits": s.info, "prior": prior, "champion": champion, "models": table,
        "threshold_sweep": mt.sweep(y["test"], p),
        "onset": {"model": onset_score(guess),
                  "baseline": {**onset_score(np.full(len(actual), typical)),
                               "label": cfg.cycle_label(typical)}},
        "duration": {"model": mt.regression(s.test.target_hours, hours_test),
                     "baseline": mt.regression(s.test.target_hours, s.test.oos_mean7)},
        "demand": mt.regression(observed[available], profile[available]),
        "backtest": folds, "trend": trend, "drift": drift, "segments": segments,
        "importance": sorted(({"feature": f, "value": float(v)}
                              for f, v in zip(cfg.FEATURES, importance)),
                             key=lambda r: -r["value"])[:15],
        "training": {"random_forest": random_forest, "iterations": cfg.ITERATIONS, "threads": cfg.THREADS, "seed": cfg.SEED,
                     "train_cap": cfg.TRAIN_CAP, "eval_cap": cfg.EVAL_CAP,
                     "features": len(cfg.FEATURES)},
        "cities": sorted(map(int, cur.city_id.unique())),
        "categories": sorted(map(int, cur.first_category_id.unique())),
        "feature_names": cfg.FEATURE_NAMES, "stages": [*meta["stages"], *timer.rows],
    }
    from .scenario import save_profiles
    save_profiles(report, rows)
    timer.add("История для сценариев", "Число наблюдений и дефицитов по дням недели за 56 дней",
              "processed/features", "scenario.json", len(rows))
    report["stages"] = [*meta["stages"], *timer.rows]
    atomic_json(cfg.ART / "report.json", report)
    return report

