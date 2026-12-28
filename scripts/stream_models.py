"""Small-batch preprocessing and XGBoost external-memory adapter."""
from __future__ import annotations

import logging
import tempfile
from pathlib import Path
import numpy as np

log = logging.getLogger("radar.stream_models")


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
    from . import storage as c
    from .low_memory import check_disk
    root = c.PROCESSED / "ml-cache"
    root.mkdir(parents=True, exist_ok=True)
    # A previous killed process leaves temporary cache. Pipeline lock is held.
    import shutil
    for stale in root.glob("xgb-*"):
        if stale.is_dir() and not stale.is_symlink():
            shutil.rmtree(stale)
    check_disk(c.ROOT, c.MIN_FREE_DISK_GB)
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
                check_disk(c.ROOT, c.MIN_FREE_DISK_GB)
                end = min(self.offset + c.TRAIN_BATCH, len(x))
                input_data(data=x.iloc[self.offset:end], label=y[self.offset:end])
                self.offset = end
                return True

        iterator = Iterator()
        data = xgb.DMatrix(iterator, nthread=c.THREADS)
        params = dict(objective="binary:logistic", eval_metric="logloss", tree_method="hist",
                      max_depth=9 if forest else 8, eta=1.0 if forest else .07,
                      subsample=.8, seed=c.SEED, nthread=c.THREADS)
        if forest:
            params.update(num_parallel_tree=min(128, c.ITERATIONS), colsample_bynode=.5)
        else:
            params.update(colsample_bytree=.8, min_child_weight=20, max_bin=256)
        model = xgb.train(params, data, num_boost_round=1 if forest else c.ITERATIONS,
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
