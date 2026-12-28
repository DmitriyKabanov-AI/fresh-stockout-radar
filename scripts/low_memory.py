"""Full-data support: bounded partitions, safe checkpoints and resource guard."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import signal
import threading
from datetime import timedelta
from pathlib import Path

log = logging.getLogger("radar.low_memory")


def free_gib(path):
    return shutil.disk_usage(path).free / 2**30


def check_disk(path, minimum):
    if minimum and free_gib(path) < minimum:
        raise RuntimeError(f"Недостаточно места: {free_gib(path):.2f} GiB < резерв {minimum} GiB ({path})")


def watch_process(proc, path, minimum, emit):
    """Stop only our subprocess group, never other projects or Docker volumes."""
    if not minimum:
        return
    def monitor():
        while proc.poll() is None:
            try:
                check_disk(path, minimum)
            except RuntimeError as exc:
                emit(str(exc) + "; остановка вычислительной задачи, результаты не очищены")
                try:
                    os.killpg(proc.pid, signal.SIGTERM)
                except ProcessLookupError:
                    return
                try:
                    proc.wait(timeout=20)
                except Exception:
                    try:
                        os.killpg(proc.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                return
            threading.Event().wait(2)
    threading.Thread(target=monitor, daemon=True).start()


def intervals(start, end, days):
    while start <= end:
        stop = min(end, start + timedelta(days=days-1))
        yield start, stop
        start = stop + timedelta(days=1)


def date_blocks(data, first, latest, days):
    """Date boundaries approximately 80/5/5/10 by observed keys, no random split."""
    import polars as pl
    origin = latest - timedelta(days=days)
    daily = (data.filter(pl.col("dt").is_between(first, origin))
             .group_by("dt").len().sort("dt").collect())
    if daily.height < 8:
        raise ValueError("Недостаточно дат для полного разделения")
    dates, counts = daily["dt"].to_list(), daily["len"].to_list()
    cumulative = __import__("numpy").cumsum(counts)
    ends, previous = [], -1
    for i, fraction in enumerate((.8, .85, .9)):
        idx = min(range(previous+1, len(dates)-(3-i)),
                  key=lambda j: abs(cumulative[j]-fraction*cumulative[-1]))
        ends.append(dates[idx])
        previous = idx
    day = timedelta(days=1)
    return dict(train=(first, ends[0]), calibration=(ends[0]+day, ends[1]),
                selection=(ends[1]+day, ends[2]), test=(ends[2]+day, origin),
                forecast=(origin+day, latest))


def target_chunks(data, start, end, *, profile, seed, max_horizon, chunk_days):
    """One row per observed target; hash chooses desired horizon; use historical
    anchor at/before desired date, fallback to latest known within 30 days.
    Test keys contain no labels. The label join occurs separately."""
    import polars as pl
    from . import model as m
    by = ["store_id", "product_id"]
    columns = m.ANCHOR_COLUMNS if profile else ["dt", *m.cfg.FEATURES]
    for lo, hi in intervals(start, end, chunk_days):
        check_disk(m.cfg.ROOT, m.cfg.MIN_FREE_DISK_GB)
        key = pl.struct(*by, "target_date").hash(seed)
        targets = (data.filter(pl.col("dt").is_between(lo, hi))
                   .select(*by, pl.col("dt").alias("target_date"))
                   .with_columns(pl.when(key % 4 == 0).then(1)
                                 .otherwise(1 + (key // 4 % max_horizon))
                                 .cast(pl.Int32).alias("_h"))
                   .with_columns((pl.col("target_date") - pl.duration(days=pl.col("_h"))).alias("_wanted"))
                   .collect().sort("_wanted"))
        if targets.is_empty():
            continue
        anchors = (data.filter(pl.col("dt").is_between(lo-timedelta(days=max_horizon), hi-timedelta(days=1)))
                   .select(columns).collect().sort("dt"))
        def join(left):
            return left.sort("_wanted").join_asof(anchors, left_on="_wanted", right_on="dt",
                                                  by=by, strategy="backward",
                                                  tolerance=f"{max_horizon-1}d", check_sortedness=False)
        joined = join(targets)
        valid = pl.col("dt").is_not_null() & ((pl.col("target_date")-pl.col("dt")).dt.total_days() <= max_horizon)
        found = joined.filter(valid)
        missing = joined.filter(~valid.fill_null(False)).select(targets.columns)
        if missing.height:
            alternate = join(missing.with_columns((pl.col("target_date")-pl.duration(days=1)).alias("_wanted")))
            found = pl.concat([found, alternate.filter(valid)], how="vertical")
        found = found.drop("_h", "_wanted").with_columns(
            (pl.col("target_date")-pl.col("dt")).dt.total_days().cast(pl.Int32).alias("horizon"))
        found = m.calendar(found.lazy()).collect().sort("target_date", *by)
        if found.height != found.select(pl.struct(*by, "target_date").n_unique()).item():
            raise RuntimeError("Повтор целевого ключа в полном наборе")
        log.info("Full-data %s—%s: %s/%s целевых строк", lo, hi, found.height, targets.height)
        yield found, targets.height


def checkpoint(meta, asof, random_forest):
    """Match complete feature snapshot and training implementation. Reuse weights
    only after a successful per-model atomic checkpoint; never reuse old Test."""
    from . import storage as c
    inputs = []
    for path in sorted((c.PROCESSED / "features").rglob("*.parquet")):
        stat = path.stat()
        inputs.append((str(path.relative_to(c.PROCESSED)), stat.st_size, stat.st_mtime_ns))
    code = []
    for name in ("model.py", "model_candidates.py", "low_memory.py", "stream_models.py", "storage.py", "isolated_models.py"):
        code.append(hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest())
    payload = [inputs, code, meta.get("revision"), meta.get("source"), str(asof), random_forest,
               c.TARGET_WINDOW, c.ITERATIONS, c.SEED, c.THREADS, c.TRAIN_BATCH,
               c.SGD_EPOCHS, c.FAST_IN_MEMORY, c.FULL_CHUNK_DAYS, c.COST_FP, c.COST_FN]
    fingerprint = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    marker = c.ART / "full_pending.json"
    if marker.is_file():
        state = c.read_json(marker)
        if state.get("fingerprint") == fingerprint:
            folder = c.ART / state["run_id"]
            if folder.is_dir():
                if not state.get("publication_started"):
                    return state, folder
                # A partially published ID must not be used for INSERT again.
                # Preserve old artifacts; copy only completed verified weights.
                from .model import FILES
                import uuid
                new = c.ART / uuid.uuid4().hex
                new.mkdir()
                completed = {}
                for key, info in state["models"].items():
                    src = folder / FILES[key]
                    if src.is_file() and src.stat().st_size == info["size"] and file_hash(src) == info["sha256"]:
                        check_disk(c.ROOT, c.MIN_FREE_DISK_GB)
                        shutil.copy2(src, new / src.name)
                        completed[key] = info
                state = {"fingerprint": fingerprint, "run_id": new.name, "models": completed}
                c.atomic_json(marker, state)
                return state, new
        log.warning("Fingerprint изменился: старый незавершённый расчёт сохранён, но не используется")
    import uuid
    state = {"fingerprint": fingerprint, "run_id": uuid.uuid4().hex, "models": {}}
    folder = c.ART / state["run_id"]
    folder.mkdir(parents=True)
    c.atomic_json(marker, state)
    return state, folder


def mark_fit(state, key, path, seconds):
    from . import storage as c
    state["models"][key] = {"size": path.stat().st_size, "seconds": seconds,
                            "sha256": file_hash(path)}
    c.atomic_json(c.ART / "full_pending.json", state)


def file_hash(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024*1024), b""):
            h.update(chunk)
    return h.hexdigest()


def finish_cleanup(report, verification):
    """Only after both independent SQL checks, with the caller holding pipeline lock.
    History in ClickHouse and operational artefacts are deliberately retained."""
    from . import storage as c
    if not c.CLEANUP_AFTER_SUCCESS or not report.get("training", {}).get("full_dataset"):
        return
    if verification["run_id"] != report["run_id"] or not verification.get("forecast"):
        raise RuntimeError("Очистка запрещена: отсутствует сверка обоих периодов")
    folder = c.ART / report["run_id"]
    meta = c.read_json(folder / "model.json")
    required = [folder / p for p in meta["files"].values()] + [
        folder / meta["refit"]["file"], folder / "forecast/onset.cbm",
        folder / "forecast/duration.cbm", folder / "model_metrics_full.csv",
        folder / "forecast_metrics.csv", folder / "month_forecasts.parquet",
        folder / "analytics_month.parquet", folder / "recovery_profile.json"]
    # Recovery artifact can be stored under a different name in storage.py.
    if not all(p.is_file() and p.stat().st_size for p in required):
        raise RuntimeError("Очистка запрещена: отсутствуют обязательные артефакты: " +
                           ", ".join(str(p) for p in required if not p.is_file()))
    if not report.get("warehouse"):
        raise RuntimeError("Очистка запрещена: не опубликована история в ClickHouse")
    spark = c.read_json(c.ART / "spark.json")
    if report.get("training", {}).get("fast_in_memory"):
        # The API needs historical chart data, not the exploded hourly warehouse.
        # Move a verified compact daily artifact into this run BEFORE purging facts.
        import polars as pl
        archive = folder / "history_daily"
        expected = spark["quality"]["rows_valid"]
        if not archive.is_dir():
            source = c.PROCESSED / "daily"
            staging = folder / ".history_daily_pending"
            if staging.exists():
                shutil.rmtree(staging)
            check_disk(c.ROOT, c.MIN_FREE_DISK_GB)
            shutil.copytree(source, staging)
            if pl.scan_parquet(staging / "**" / "*.parquet", hive_partitioning=True).select(pl.len()).collect().item() != expected:
                raise RuntimeError("Очистка запрещена: неполный архив дневной истории")
            staging.rename(archive)
        if pl.scan_parquet(archive / "**" / "*.parquet", hive_partitioning=True).select(pl.len()).collect().item() != expected:
            raise RuntimeError("Очистка запрещена: дневной архив повреждён")
        report["history_artifact"] = "history_daily"
        c.atomic_json(c.ART / "report.json", report)
        with c.clickhouse() as client:
            # Owned project tables: predictions and ml_model_metrics remain intact.
            for table in ("hourly", "hourly_stage", "daily", "daily_stage"):
                client.command(f"TRUNCATE TABLE {table}")
    else:
        with c.clickhouse() as client:
            for table, expected in (("daily", spark["quality"]["rows_valid"]), ("hourly", spark["hourly_rows"])):
                if client.query(f"SELECT count() FROM {table}").result_rows[0][0] != expected:
                    raise RuntimeError(f"Очистка запрещена: неполная история {table}")
    before = free_gib(c.ROOT)
    for path in (c.RAW, c.PROCESSED, c.DATA / "spark-temp"):
        if path.is_symlink():
            raise RuntimeError("Не удаляем символьную ссылку: " + str(path))
        if path.exists():
            shutil.rmtree(path)
        path.mkdir(parents=True, exist_ok=True)
    c.atomic_json(c.ART / "cleanup.json", {"run_id": report["run_id"],
                                           "free_before_gib": before,
                                           "free_after_gib": free_gib(c.ROOT)})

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
        import math
        return dict(n=self.n, mae=self.absolute/self.n if self.n else None,
                    rmse=math.sqrt(self.squared/self.n) if self.n else None,
                    wape=self.absolute/self.actual if self.actual else None,
                    bias=self.bias/self.n if self.n else None)
