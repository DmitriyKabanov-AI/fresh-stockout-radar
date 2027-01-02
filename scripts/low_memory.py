"""Full-data support: bounded partitions, safe checkpoints and resource guard."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import signal
import threading
import time
from datetime import timedelta
from pathlib import Path

log = logging.getLogger("radar.low_memory")


CG = Path("/sys/fs/cgroup")


def _read(path):
    try:
        return path.read_text().strip()
    except OSError:
        return None


def _int(value):
    try:
        return int(value)
    except (ValueError, TypeError):
        return None


def snapshot(root):
    ram = _int(_read(CG / "memory.current"))
    limit = _int(_read(CG / "memory.max"))
    stat = _read(CG / "cpu.stat") or ""
    cpu = next((_int(line.split()[1]) for line in stat.splitlines()
                if line.startswith("usage_usec ")), None)
    if ram is None:
        ram = _int(_read(CG / "memory/memory.usage_in_bytes"))
        limit = _int(_read(CG / "memory/memory.limit_in_bytes"))
    if cpu is None:
        ns = _int(_read(CG / "cpuacct/cpuacct.usage"))
        cpu = ns / 1000 if ns is not None else None
    cores = float(len(os.sched_getaffinity(0))) if hasattr(os, "sched_getaffinity") else float(os.cpu_count() or 1)
    quota = (_read(CG / "cpu.max") or "").split()
    if len(quota) == 2 and quota[0] != "max":
        cores = min(cores, int(quota[0]) / int(quota[1]))
    else:
        q = _int(_read(CG / "cpu/cpu.cfs_quota_us"))
        p = _int(_read(CG / "cpu/cpu.cfs_period_us"))
        if q and q > 0 and p:
            cores = min(cores, q / p)
    try:
        disk = shutil.disk_usage(root).free
    except OSError:
        disk = None
    return {"at": time.monotonic(), "ram_bytes": ram, "ram_limit_bytes": limit if limit and limit < 2**50 else None,
            "cpu_us": cpu, "cpu_cores": cores, "disk_free_bytes": disk}


def observation(root):
    s = snapshot(root)
    return {k: s[k] for k in ("ram_bytes", "ram_limit_bytes", "cpu_cores", "disk_free_bytes")}


class StageProbe:
    """One sampler per stage journal. Samples every second; exact boundary reads."""
    def __init__(self, root):
        self.root = root
        self.lock = threading.Lock()
        self.stop_event = threading.Event()
        self.samples = [snapshot(root)]
        self.thread = threading.Thread(target=self._sample, daemon=True)
        self.thread.start()

    def _sample(self):
        while not self.stop_event.wait(1):
            with self.lock:
                self.samples.append(snapshot(self.root))

    def take(self):
        with self.lock:
            self.samples.append(snapshot(self.root))
            samples = self.samples
            self.samples = [samples[-1]]
        a, b = samples[0], samples[-1]
        def stat(key, op):
            v = [s[key] for s in samples if s[key] is not None]
            return op(v) if v else None
        def cpu(x, y):
            if x["cpu_us"] is None or y["cpu_us"] is None or y["at"] <= x["at"]:
                return None
            return round(max(0., (y["cpu_us"] - x["cpu_us"]) / 1e6 / (y["at"]-x["at"]) / y["cpu_cores"] * 100), 1)
        intervals = [cpu(x, y) for x, y in zip(samples, samples[1:]) if y["at"] - x["at"] >= .2]
        intervals = [v for v in intervals if v is not None]
        avg = cpu(a, b)
        return {"ram_start_bytes": a["ram_bytes"], "ram_peak_bytes": stat("ram_bytes", max),
                "ram_end_bytes": b["ram_bytes"], "ram_limit_bytes": b["ram_limit_bytes"],
                "cpu_avg_pct": avg, "cpu_peak_pct": max(intervals) if intervals else None,
                "cpu_cores": b["cpu_cores"], "disk_start_free_bytes": a["disk_free_bytes"],
                "disk_min_free_bytes": stat("disk_free_bytes", min), "disk_end_free_bytes": b["disk_free_bytes"],
                "sample_count": len(samples), "sample_interval_sec": 1}

    def close(self):
        self.stop_event.set()
        self.thread.join(timeout=2)


def read_cgroup():
    """Best-effort cgroup v2 diagnostics. An increased oom_kill confirms an OOM kill."""
    root = CG
    data = {}
    for key in ('memory.max', 'memory.current', 'memory.peak'):
        try:
            data[key] = (root / key).read_text().strip()
        except OSError:
            pass
    try:
        data.update({k: int(v) for k, v in (line.split() for line in (root / 'memory.events').read_text().splitlines())})
    except (OSError, ValueError):
        pass
    # cgroup v1: failcnt counts allocation failures; it is not evidence of an OOM kill by itself.
    for key in ('memory.limit_in_bytes', 'memory.usage_in_bytes', 'memory.failcnt'):
        try:
            data[key] = (root / 'memory' / key).read_text().strip()
        except OSError:
            pass
    return data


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


def target_chunks(data, start, end, *, profile, seed, max_horizon, chunk_days, uniform_horizons=False):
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
        # Monthly inference has one prediction per lead time. Keep the historical
        # ML Test/Selection key-to-anchor mapping unchanged for comparability.
        horizon = (1 + key % max_horizon if uniform_horizons else
                   pl.when(key % 4 == 0).then(1).otherwise(1 + (key // 4 % max_horizon)))
        targets = (data.filter(pl.col("dt").is_between(lo, hi))
                   .select(*by, pl.col("dt").alias("target_date"))
                   .with_columns(horizon.cast(pl.Int32).alias("_h"))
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
    for name in ("model.py", "stream_models.py", "isolated_models.py", "low_memory.py", "storage.py", "metrics.py"):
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
