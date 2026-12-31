"""Классификаторы sklearn, пакетная подготовка признаков и адаптер XGBoost."""
from __future__ import annotations

import logging
import shutil
import tempfile
from pathlib import Path

import joblib
import numpy as np

from . import storage as cfg
from .low_memory import check_disk

log = logging.getLogger("radar.model")


# Горизонт добавляется при обучении. В Spark храним одну строку на пару и дату.
FEATURES = [*cfg.FEATURES, "horizon"]
NUMERIC = [*cfg.NUMERIC, "horizon"]


class NativeXGB:
    """Expose the subset of the sklearn API used by model.py; UBJ is native."""
    def __init__(self, booster):
        self.booster = booster

    def get_booster(self):
        return self.booster

    def predict_proba(self, x):
        p = self.booster.inplace_predict(x)
        return np.column_stack((1-p, p))

    def save_model(self, path):
        self.booster.save_model(path)


def fit_xgboost(x, y, *, forest):
    import xgboost as xgb
    root = cfg.PROCESSED / "ml-cache"
    root.mkdir(parents=True, exist_ok=True)
    # A previous killed process leaves temporary cache. Pipeline lock is held.
    for stale in root.glob("xgb-*"):
        if stale.is_dir() and not stale.is_symlink():
            shutil.rmtree(stale)
    check_disk(cfg.ROOT, cfg.MIN_FREE_DISK_GB)
    with tempfile.TemporaryDirectory(prefix="xgb-", dir=root) as folder:
        class Iterator(xgb.DataIter):
            def __init__(self):
                self.offset = 0
                super().__init__(cache_prefix=str(Path(folder) / "pages"), release_data=True)

            def reset(self):
                self.offset = 0

            def next(self, input_data):
                if self.offset >= len(x):
                    return False
                check_disk(cfg.ROOT, cfg.MIN_FREE_DISK_GB)
                end = min(self.offset + cfg.TRAIN_BATCH, len(x))
                input_data(data=x.iloc[self.offset:end], label=y[self.offset:end])
                self.offset = end
                return True

        iterator = Iterator()
        data = xgb.DMatrix(iterator, nthread=cfg.THREADS)
        params = dict(objective="binary:logistic", eval_metric="logloss", tree_method="hist",
                      max_depth=9 if forest else 8, eta=1.0 if forest else .07,
                      subsample=.8, seed=cfg.SEED, nthread=cfg.THREADS)
        if forest:
            params.update(num_parallel_tree=min(128, cfg.ITERATIONS), colsample_bynode=.5)
        else:
            params.update(colsample_bytree=.8, min_child_weight=20, max_bin=256)
        model = xgb.train(params, data, num_boost_round=1 if forest else cfg.ITERATIONS,
                          verbose_eval=False)
        del data, iterator
        return NativeXGB(model)


class BatchPreprocessor:
    """Train-only statistics, no dense N×one-hot matrix. Serializable with joblib.
    Numerical medians are calculated one column at a time; each scaler pass
    and each transformed batch is bounded by the configured batch size."""
    def __init__(self, numeric, categorical, batch_size):
        self.numeric, self.categorical, self.batch_size = list(numeric), list(categorical), batch_size

    def _numeric(self, x):
        values = x[self.numeric].to_numpy(dtype=np.float32, copy=True)
        return np.where(np.isfinite(values), values, self.medians).astype(np.float32, copy=False)

    def fit(self, x):
        from sklearn.preprocessing import StandardScaler, OneHotEncoder
        import pandas as pd
        self.medians = np.asarray([float(x[col].median()) if x[col].notna().any() else 0.
                                   for col in self.numeric], dtype=np.float32)
        self.scaler = StandardScaler()
        self.encoder = OneHotEncoder(handle_unknown="ignore", sparse_output=True, dtype=np.float32)
        # One column vocabulary each; the synthetic rows here are only a way to
        # initialize category vocabularies, not observations used for ML.
        categories = [np.sort(x[col].unique()) for col in self.categorical]
        self.encoder.set_params(categories=categories)
        self.encoder.fit(pd.DataFrame({col: [cat[0]] for col, cat in zip(self.categorical, categories)}))
        for start in range(0, len(x), self.batch_size):
            self.scaler.partial_fit(self._numeric(x.iloc[start:start+self.batch_size]))
        return self

    def transform(self, x):
        from scipy.sparse import csr_matrix, hstack
        num = csr_matrix(self.scaler.transform(self._numeric(x)).astype(np.float32, copy=False))
        return hstack((num, self.encoder.transform(x[self.categorical])), format="csr", dtype=np.float32)

    def get_feature_names_out(self):
        return np.asarray([f"num__{x}" for x in self.numeric] +
                          [f"cat__{x}" for x in self.encoder.get_feature_names_out(self.categorical)])


# Дополнительные кандидаты проходят общую калибровку и отбор в model.py.
def _logit(p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


class SklearnTreeModel:
    family = "forest"
    def estimator(self, cfg):
        raise NotImplementedError

    def fit(self, x, y):
        from sklearn.impute import SimpleImputer
        self.features = list(FEATURES)
        self.prep = SimpleImputer(strategy="median", keep_empty_features=True)
        z = self.prep.fit_transform(x[self.features]).astype(np.float32)
        self.m = self.estimator(cfg).fit(z, y)
        return self

    def raw(self, x):
        z = self.prep.transform(x[self.features]).astype(np.float32)
        return self.m.predict_proba(z)[:, 1]

    def contributions(self, x):
        """Path decomposition, not SHAP: sum = clipped raw logit minus root logit.

        Attribute each change in positive-class probability along a tree path
        to its split feature, average over the forest, and rescale to log odds.
        Keep memory bounded by processing at most 4,096 observations per batch.
        """
        z = self.prep.transform(x[self.features]).astype(np.float32)
        trees = getattr(self.m, "estimators_", [self.m])
        out = np.zeros((len(z), len(self.features)), dtype=np.float64)
        for start in range(0, len(z), 4096):
            a = z[start:start + 4096]
            dest = out[start:start + len(a)]
            roots, leaves = 0., np.zeros(len(a))
            for est in trees:
                t = est.tree_
                counts = t.value[:, 0, :]
                p = counts[:, 1] / counts.sum(1)
                roots += p[0]
                nodes = np.zeros(len(a), dtype=np.intp)
                ids = np.arange(len(a))
                while len(ids):
                    current = nodes[ids]
                    feature = t.feature[current]
                    active = feature >= 0
                    if not active.any():
                        break
                    ii, current, feature = ids[active], current[active], feature[active]
                    child = np.where(a[ii, feature] <= t.threshold[current],
                                     t.children_left[current], t.children_right[current])
                    dest[ii, feature] += p[child] - p[current]
                    nodes[ii] = child
                    ids = ii
                leaves += p[nodes]
            dest /= len(trees)
            baseline = roots / len(trees)
            final = leaves / len(trees)
            diff = final - baseline
            factor = np.divide(_logit(final) - _logit(baseline), diff,
                               out=np.full_like(diff, 1 / max(baseline*(1-baseline), 1e-6)),
                               where=np.abs(diff) > 1e-12)
            dest *= factor[:, None]
        return out

    def save(self, folder: Path):
        path = folder / (self.key + ".joblib")
        joblib.dump({"model": self.m, "prep": self.prep, "features": self.features}, path, compress=3)
        return path

    def restore(self, folder: Path):
        data = joblib.load(folder / (self.key + ".joblib"))
        self.m, self.prep, self.features = data["model"], data["prep"], data["features"]
        return self


class DecisionTreeModel(SklearnTreeModel):
    key, name, family = "decision_tree", "Decision Tree", "tree"
    def estimator(self, cfg):
        from sklearn.tree import DecisionTreeClassifier
        return DecisionTreeClassifier(max_depth=12, min_samples_leaf=100, random_state=cfg.SEED)


class ClassicRandomForestModel(SklearnTreeModel):
    key, name = "sklearn_rf", "Random Forest · sklearn"
    def estimator(self, cfg):
        from sklearn.ensemble import RandomForestClassifier
        return RandomForestClassifier(n_estimators=max(16, min(64, cfg.ITERATIONS)), max_depth=12,
                                      min_samples_leaf=80, max_features="sqrt", max_samples=.65,
                                      n_jobs=min(4, cfg.THREADS) if cfg.FAST_IN_MEMORY else (1 if cfg.FULL_DATASET else cfg.THREADS), random_state=cfg.SEED)


class ExtraTreesModel(SklearnTreeModel):
    key, name = "extra_trees", "Extra Trees"
    def estimator(self, cfg):
        from sklearn.ensemble import ExtraTreesClassifier
        return ExtraTreesClassifier(n_estimators=max(16, min(64, cfg.ITERATIONS)), max_depth=12,
                                    min_samples_leaf=80, max_features="sqrt",
                                    n_jobs=min(4, cfg.THREADS) if cfg.FAST_IN_MEMORY else (1 if cfg.FULL_DATASET else cfg.THREADS), random_state=cfg.SEED)


class LinearCandidate(SklearnTreeModel):
    """Same numeric and low-cardinality categorical scheme as LogReg."""
    family = "linear"
    onehot = ["city_id", "first_category_id", "management_group_id", "next_dow", "next_month"]

    def fit(self, x, y):
        from sklearn.compose import ColumnTransformer
        from sklearn.impute import SimpleImputer
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import StandardScaler, OneHotEncoder
        self.features = list(FEATURES)
        cols = [c for c in NUMERIC if c not in self.onehot]
        if cfg.FULL_DATASET:
            self.prep = BatchPreprocessor(cols, self.onehot, cfg.TRAIN_BATCH).fit(x)
            self.m = self.estimator(cfg)
            epochs = cfg.SGD_EPOCHS if self.key == "sgd" else 1
            total = seen = None
            for epoch in range(epochs):
                starts = list(range(0, len(x), cfg.TRAIN_BATCH))
                if self.key == "sgd":
                    np.random.default_rng(cfg.SEED + epoch).shuffle(starts)
                for start in starts:
                    end = min(len(x), start + cfg.TRAIN_BATCH)
                    z = self.prep.transform(x.iloc[start:end])
                    if epoch == 0:
                        v = np.asarray(z.sum(axis=0)).ravel().astype(float)
                        total = v if total is None else total + v
                        seen = (seen or 0) + end-start
                    self.m.partial_fit(z.toarray() if self.key == "gaussian_nb" else z,
                                       y[start:end], classes=np.array([0, 1]))
                log.info("%s: epoch %s/%s, %s rows", self.key, epoch+1, epochs, len(x))
            self.center = total / seen
            return self
        self.prep = ColumnTransformer([
            ("num", make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), StandardScaler()), cols),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False, dtype=np.float32), self.onehot),
        ])
        z = self.prep.fit_transform(x[self.features]).astype(np.float32)
        self.m = self.estimator(cfg).fit(z, y)
        self.center = z.mean(0)
        return self

    def raw(self, x):
        z = self.prep.transform(x[self.features]).astype(np.float32)
        if self.key == "gaussian_nb" and hasattr(z, "toarray"):
            z = z.toarray()
        return self.m.predict_proba(z)[:, 1]

    def contributions(self, x):
        z = self.prep.transform(x[self.features]).astype(np.float32)
        if hasattr(z, "toarray"):
            z = z.toarray()
        parts = self.components(z)
        out = np.zeros((len(x), len(self.features)))
        for j, name in enumerate(self.prep.get_feature_names_out()):
            group, col = name.split("__", 1)
            if group == "cat":
                col = col.rsplit("_", 1)[0]
            out[:, self.features.index(col)] += parts[:, j]
        return out

    def save(self, folder: Path):
        path = folder / (self.key + ".joblib")
        joblib.dump({"model": self.m, "prep": self.prep, "features": self.features,
                     "center": self.center}, path, compress=3)
        return path

    def restore(self, folder: Path):
        saved = joblib.load(folder / (self.key + ".joblib"))
        self.m, self.prep, self.features, self.center = (
            saved["model"], saved["prep"], saved["features"], saved["center"])
        return self


class SGDModel(LinearCandidate):
    key, name = "sgd", "SGD · Elastic Net"
    def estimator(self, cfg):
        from sklearn.linear_model import SGDClassifier
        return SGDClassifier(loss="log_loss", penalty="elasticnet", l1_ratio=.15, alpha=1e-4,
                             max_iter=100, tol=1e-3, random_state=cfg.SEED)

    def components(self, z):
        return (z - self.center) * self.m.coef_[0]


class GaussianNBModel(LinearCandidate):
    key, name, family = "gaussian_nb", "Gaussian Naive Bayes", "bayes"
    def estimator(self, cfg):
        from sklearn.naive_bayes import GaussianNB
        return GaussianNB(var_smoothing=1e-7)

    def components(self, z):
        # Difference of the two per-feature Gaussian log densities, centered
        # on Train. The class-prior log odds is a constant and cancels.
        theta, var = self.m.theta_, self.m.var_
        def lod(a):
            return -.5 * ((a-theta[1])**2 / var[1] - (a-theta[0])**2 / var[0]
                          + np.log(var[1]/var[0]))
        return lod(z) - lod(self.center)


EXTRA_MODELS = {cls.key: cls for cls in (
    DecisionTreeModel, ClassicRandomForestModel, ExtraTreesModel, SGDModel, GaussianNBModel,
)}
EXTRA_FILES = {key: key + ".joblib" for key in EXTRA_MODELS}
