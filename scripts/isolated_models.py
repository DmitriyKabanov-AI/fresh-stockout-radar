"""One independent process per classifier. Temporary Arrow IPC files are shared
between sequential workers, never a sample of the dataset. Workers exit before
the next model starts so native allocators cannot accumulate across fits."""
from __future__ import annotations

import argparse
import logging
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

import numpy as np
import pandas as pd
from . import storage as cfg

log = logging.getLogger("radar.model")


def write_matrix(path, x, y=None):
    import pyarrow as pa
    import pyarrow.feather as feather
    table = pa.Table.from_pandas(x, preserve_index=False)
    if y is not None:
        table = table.append_column("_label", pa.array(y))
    feather.write_feather(table, str(path), compression="lz4")


def read_matrix(path):
    import pyarrow.feather as feather
    df = feather.read_feather(str(path), memory_map=True)
    y = df.pop("_label").to_numpy() if "_label" in df else None
    return df, y


def invoke(*args):
    subprocess.run([sys.executable, "-u", "-m", "scripts.isolated_models", *map(str, args)],
                   check=True)


def fit_saved(key, x, y, folder):
    """Refit/backtest: return restored lightweight estimator after worker exits."""
    from .model import restore_explainer
    cfg.PROCESSED.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="isolated-fit-", dir=cfg.PROCESSED) as tmp:
        path = Path(tmp) / "train.arrow"
        write_matrix(path, x, y)
        invoke("fit", key, path, folder)
    return restore_explainer(folder, key)


def _fit(key, path, folder):
    from .model import MODELS, FILES
    x, y = read_matrix(path)
    started = time.perf_counter()
    estimator = MODELS[key]().fit(x, y)
    seconds = time.perf_counter() - started
    # A worker killed during save must not overwrite an existing valid weight.
    with tempfile.TemporaryDirectory(prefix=".fit-", dir=folder) as tmp:
        estimator.save(Path(tmp))
        os.replace(Path(tmp) / FILES[key], folder / FILES[key])
    return estimator, seconds


def candidate(key, shared, folder, reuse):
    from .model import MODELS, Platt, _predict_batches, restore_explainer
    from . import metrics as mt
    if reuse:
        estimator = restore_explainer(folder, key)
        seconds = None
    else:
        estimator, seconds = _fit(key, shared / "train.arrow", folder)
    name = MODELS[key].name
    x, y = read_matrix(shared / "calibration.arrow")
    raw = _predict_batches(estimator, None, x, name + " Calibration")
    calibrator = Platt().fit(raw, y, x)
    cal = calibrator(raw, x)
    del raw, x, y
    x, y = read_matrix(shared / "selection.arrow")
    validation = mt.classification(y, _predict_batches(estimator, calibrator, x, name + " Selection"),
                                  mt.cost_threshold(cfg.COST_FP, cfg.COST_FN),
                                  cfg.read_json(shared / "config.json")["prior"], cfg.COST_FP, cfg.COST_FN)
    del x, y
    x, _ = read_matrix(shared / "test.arrow")
    test = _predict_batches(estimator, calibrator, x, name + " Test")
    del x
    x, _ = read_matrix(shared / "planned.arrow")
    started = time.perf_counter()
    forecast = _predict_batches(estimator, calibrator, x, name + " Forecast")
    perf = (time.perf_counter() - started) * 1_000_000 / len(x)
    np.savez(shared / "prediction.npz", cal=cal, test=test, forecast=forecast)
    cfg.atomic_json(shared / "result.json", {"seconds": seconds, "platt": calibrator.params(),
                    "validation": validation, "inference_ms_per_1000": perf})
    log.info("ML %s: worker завершён; память процесса освобождается ОС", name)


def fit_aux(which, path, folder):
    from .model import OnsetModel, fit_duration
    x, y = read_matrix(path)
    if which == "onset":
        item = OnsetModel().fit(x, y.astype(int)).m
    else:
        item = fit_duration(x, y.astype(float))
    with tempfile.TemporaryDirectory(prefix=".aux-", dir=folder) as tmp:
        dest = Path(tmp) / (which + ".cbm")
        item.save_model(str(dest))
        os.replace(dest, folder / dest.name)


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["candidate", "fit", "aux"])
    parser.add_argument("key")
    parser.add_argument("source", type=Path)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--reuse", action="store_true")
    args = parser.parse_args()
    args.folder.mkdir(parents=True, exist_ok=True)
    if args.mode == "candidate":
        candidate(args.key, args.source, args.folder, args.reuse)
    elif args.mode == "fit":
        _fit(args.key, args.source, args.folder)
    else:
        fit_aux(args.key, args.source, args.folder)


if __name__ == "__main__":
    main()
