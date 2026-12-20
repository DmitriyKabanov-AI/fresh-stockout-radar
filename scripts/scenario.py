"""Scenario forecasts for 1–30 replenishment cycles using known historical labels."""
from __future__ import annotations

from datetime import date, timedelta
from threading import Lock

from . import config as cfg, storage

LOOKBACK = 56
MIN_HISTORY = 7
SMOOTHING = 4
_profiles: dict = {}
_profile_lock = Lock()


def pair_key(row: dict) -> tuple[int, int]:
    return int(row["store_id"]), int(row["product_id"])


def read_profiles(report: dict, rows: list[dict]) -> dict:
    """Read only labels that were observable on the last day of the report.

    The label definition is selected by the saved report, not the environment.
    A complete overnight cycle needs the following day's observations.
    """
    import polars as pl

    asof = date.fromisoformat(report["asof"])
    cycle = report["target_window"] == "cycle"
    end = asof - timedelta(days=int(cycle))
    start = end - timedelta(days=LOOKBACK - 1)
    label = "target_cycle_any" if cycle else "target_open_any"
    path = cfg.PROCESSED / "features"
    paths = sorted(path.glob("**/*.parquet"))
    if not paths:
        raise FileNotFoundError("Не найдены подготовленные признаки processed/features.")
    pairs = sorted(set(map(pair_key, rows)))
    if not pairs:
        return {}
    active = pl.DataFrame(pairs, schema={"store_id": pl.Int64, "product_id": pl.Int64}, orient="row").lazy()
    records = (
        pl.scan_parquet([str(p) for p in paths], hive_partitioning=False)
        .filter(pl.col("target_date").is_between(start, end) & pl.col(label).is_in([0, 1]))
        .select("store_id", "product_id", "target_date", label)
        .with_columns(pl.col("store_id", "product_id").cast(pl.Int64))
        .join(active, on=["store_id", "product_id"], how="semi")
        .group_by("store_id", "product_id", pl.col("target_date").dt.weekday().alias("dow"))
        .agg(pl.len().alias("n"), pl.col(label).sum().alias("positive"))
        .collect(engine="streaming")
    )
    out: dict[tuple[int, int], list[list[int]]] = {}
    for store, product, dow, n, positive in records.iter_rows():
        profile = out.setdefault((store, product), [[0, 0] for _ in range(7)])
        profile[dow - 1] = [int(n), int(positive)]
    return out


def profile_metadata(report: dict) -> dict:
    return {"run_id": report["run_id"], "asof": report["asof"],
            "target_window": report["target_window"], "lookback": LOOKBACK}


def save_profiles(report: dict, rows: list[dict]) -> None:
    """Persist only aggregated counts in the same versioned folder as the models."""
    profiles = read_profiles(report, rows)
    storage.atomic_json(cfg.ART / report["run_id"] / "scenario.json", {
        "meta": profile_metadata(report),
        "rows": [[store, product, profile] for (store, product), profile in profiles.items()],
    })


def load_profiles(report: dict, rows: list[dict]) -> dict:
    path = cfg.ART / report["run_id"] / "scenario.json"
    if path.exists():
        saved = storage.read_json(path)
        if saved.get("meta") == profile_metadata(report):
            return {(s, p): history for s, p, history in saved["rows"]}
    # Previous versions have no saved history. Reject a different dataset or revision.
    meta_path = cfg.ART / "spark.json"
    if meta_path.exists():
        meta = storage.read_json(meta_path)
        if any(meta.get(k) != report.get(k) for k in ("dataset", "revision", "source")):
            raise FileNotFoundError("Подготовленные данные не соответствуют отчёту.")
    return read_profiles(report, rows)


def profiles_for(report: dict, rows: list[dict]) -> dict:
    # A single run shares its historical counts across filters and horizons.
    key = (report["run_id"], report["asof"], report["target_window"])
    with _profile_lock:
        if _profiles.get("key") != key:
            values = load_profiles(report, rows)
            _profiles.clear()
            _profiles.update(key=key, values=values)
        return _profiles["values"]


def pair_curve(p1: float, profile: list[list[int]] | None, first: date, days: int):
    """Preserve p1; progressively rely on smoothed frequency for each weekday."""
    if days == 1:
        return [p1]
    if not profile:
        return None
    n = sum(v[0] for v in profile)
    if n < MIN_HISTORY:
        return None
    prior = sum(v[1] for v in profile) / n
    result = [p1]
    for h in range(2, days + 1):
        count, positive = profile[(first.weekday() + h - 1) % 7]
        seasonal = (positive + SMOOTHING * prior) / (count + SMOOTHING)
        result.append(p1 / h + seasonal * (1 - 1 / h))
    return result


def forecast(report: dict, rows: list[dict], profiles: dict, days: int,
             threshold: float, group_by: str) -> dict:
    first = date.fromisoformat(report["target_date"])
    dates = [first + timedelta(days=i) for i in range(days)]
    daily = [{"date": str(d), "expected": 0.0, "alerts": 0} for d in dates]
    groups: dict[int, dict] = {}
    eligible = 0
    expected_pair_days = 0.0
    id_field = {"category": "first_category_id", "product": "product_id", "store": "store_id"}[group_by]
    for row in rows:
        group_id = row[id_field]
        group = groups.setdefault(group_id, {"id": group_id, "total": 0, "pairs": 0,
                                             "expected": 0.0, "alerts": 0,
                                             "expected_pair_days": 0.0})
        group["total"] += 1
        ps = pair_curve(float(row["probability"]), profiles.get(pair_key(row)), first, days)
        if ps is None:
            continue
        eligible += 1
        group["pairs"] += 1
        for d, p in zip(daily, ps):
            d["expected"] += p
            d["alerts"] += int(p >= threshold)
        total = sum(ps)
        expected_pair_days += total
        group["expected_pair_days"] += total
        group["expected"] += ps[-1]
        group["alerts"] += int(ps[-1] >= threshold)
    for g in groups.values():
        g["mean_risk"] = g["expected"] / g["pairs"] if g["pairs"] else None
    ranking = sorted(groups.values(), key=lambda g: (-g["expected"], g["id"]))
    return {
        "run_id": report["run_id"], "asof": report["asof"], "days": days,
        "threshold": threshold, "group_by": group_by, "target_date": str(dates[-1]),
        "method": "ml" if days == 1 else "weekday_scenario",
        "lookback": LOOKBACK, "min_history": MIN_HISTORY,
        "summary": {"total": len(rows), "pairs": eligible,
                    "expected": daily[-1]["expected"], "alerts": daily[-1]["alerts"],
                    "expected_pair_days": expected_pair_days},
        "daily": daily, "groups": ranking,
    }
