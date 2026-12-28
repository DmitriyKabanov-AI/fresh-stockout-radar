"""Sample actual engine cgroup resources, not estimates or lifetime memory.peak."""
from pathlib import Path
import os
import shutil
import threading
import time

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
