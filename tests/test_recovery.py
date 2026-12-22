from datetime import date

import polars as pl
from scripts.storage import recovery_profile


def test_recovery_profile_uses_only_historical_cohort_and_adjacent_status():
    report = {"run_id": "test", "holdout": {"origin": "2025-06-20"}}
    def row(day, store, product, states):
        status = [0] * 24
        for hour, value in states.items():
            status[hour] = value
        return {"dt": date.fromisoformat(day), "store_id": store,
                "product_id": product, "observed_status": status}
    history = pl.DataFrame([
        row("2025-06-19", 1, 1, {6: 1, 7: 1, 23: 1}),
        row("2025-06-20", 1, 1, {7: 1}),
        row("2025-06-20", 2, 1, {7: 1, 8: None}),
        row("2025-06-21", 1, 1, {7: 1}),
        row("2025-05-01", 1, 1, {7: 1}),
        row("2025-06-20", 3, 1, {7: 1}),
    ]).lazy()
    cohort = pl.DataFrame({"store_id": [1, 2], "product_id": [1, 1],
                            "first_category_id": [3, 4]})
    profile = recovery_profile(report, history, cohort)
    assert profile["start"] == "2025-05-24"
    assert profile["end"] == "2025-06-20"
    net = profile["network"]
    assert net["days"] == 2 and net["pair_days"] == 3
    hour = next(h for h in net["hours"] if h["hour"] == 8)
    assert hour["restored"] == 2 and hour["previous_deficit"] == 2
    assert hour["mean_restored"] == 1 and hour["probability"] == 1
    midnight = next(h for h in net["hours"] if h["slot"] == 0)
    assert midnight["hour"] == 0 and midnight["observed"] == 1
    assert midnight["restored"] == 1 and midnight["previous_deficit"] == 1
    assert midnight["mean_restored"] == 0.5 and midnight["probability"] == 1
    assert net["complete_episodes"] == 3 and net["mean_wait_hours"] == 4/3
    assert [c["id"] for c in profile["categories"]] == [3, 4]
    assert [s["id"] for s in profile["stores"]] == [1, 2]

def test_midnight_uses_previous_calendar_day_without_gap_or_test_leak():
    report={"run_id":"test","holdout":{"origin":"2025-06-20"}}
    def row(day, product, first, last):
        return {"dt":date.fromisoformat(day),"store_id":1,"product_id":product,
                "observed_status":[first]+[0]*22+[last]}
    history=pl.DataFrame([
        row("2025-06-17",1,0,1), row("2025-06-18",1,0,1),
        row("2025-06-20",1,0,1), row("2025-06-21",1,0,1),
        row("2025-06-19",2,0,1), row("2025-06-20",2,1,1),
    ]).lazy()
    cohort=pl.DataFrame({"store_id":[1,1],"product_id":[1,2],"first_category_id":[1,1]})
    profile=recovery_profile(report,history,cohort,lookback=3)
    midnight=next(h for h in profile["network"]["hours"] if h["slot"]==0)
    # 17→18 и 19→20 для товара 2. Пропущенный 19-й день товара 1
    # и закрытый 21-й день не должны образовать переходы.
    assert midnight["observed"]==2
    assert midnight["previous_deficit"]==2
    assert midnight["restored"]==1


def test_night_onsets_are_first_in_cycle_and_never_look_into_holdout():
    report = {"run_id": "test", "holdout": {"origin": "2025-06-20"}}
    def row(day, product, states):
        hours = [0]*24
        for h, value in states.items():
            hours[h] = value
        return {"dt": date.fromisoformat(day), "store_id": 1, "product_id": product,
                "observed_status": hours}
    history = pl.DataFrame([
        row("2025-06-19", 1, {22: 1}), row("2025-06-20", 1, {0: 1}),
        row("2025-06-19", 2, {}), row("2025-06-20", 2, {0: 1, 1: 1}),
        row("2025-06-19", 3, {12: 1}), row("2025-06-20", 3, {0: 1}),
        row("2025-06-19", 4, {17: None}), row("2025-06-20", 4, {0: 1}),
        row("2025-06-20", 5, {}), row("2025-06-21", 5, {0: 1}),
        row("2025-06-18", 6, {}), row("2025-06-20", 6, {0: 1}),
        row("2025-06-19", 7, {}), row("2025-06-20", 7, {1: 1}),
    ]).lazy()
    cohort = pl.DataFrame({"store_id": [1]*7, "product_id": list(range(1,8)), "first_category_id": [1]*7})
    profile = recovery_profile(report, history, cohort, lookback=3)
    night = {h["hour"]: h for h in profile["network"]["night_onset"]}
    assert len(night) == 8
    assert night[22]["onsets"] == 1
    assert night[0]["at_risk"] == 13 and night[0]["onsets"] == 5
    assert night[1]["at_risk"] == 8 and night[1]["onsets"] == 1
    assert night[2]["at_risk"] == 7 and night[2]["onsets"] == 0


def test_recovery_partitioned_parquet_matches_in_memory(tmp_path):
    """Spark-style Hive partitions + wide parquet schema + midnight self-join."""
    report = {"run_id": "test", "holdout": {"origin": "2025-06-20"}}
    rows = []
    for day in ("2025-05-31", "2025-06-01", "2025-06-19", "2025-06-20", "2025-06-21"):
        for product in (1, 2):
            hours = [0] * 24
            if product == 1 and day in ("2025-05-31", "2025-06-19"):
                hours[23] = 1
            if product == 2 and day == "2025-06-20":
                hours[0] = 1
            dt = date.fromisoformat(day)
            rows.append({"dt": dt, "store_id": 1, "product_id": product, "observed_status": hours,
                         "month": dt.year * 100 + dt.month,
                         **{f"feature_{i}": i for i in range(74)}})
    frame = pl.DataFrame(rows)
    for (month,), group in frame.partition_by("month", as_dict=True).items():
        folder = tmp_path / f"month={month}"
        folder.mkdir()
        for i, part in enumerate(group.iter_slices(2)):
            part.drop("month").write_parquet(folder / f"part-{i}.parquet")
    cohort = pl.DataFrame({"store_id": [1, 1], "product_id": [1, 2], "first_category_id": [5, 6]})
    scan = pl.scan_parquet(tmp_path / "**" / "*.parquet", hive_partitioning=True).filter(
        pl.col("month").is_between(202505, 202506))
    expected = recovery_profile(report, frame.lazy(), cohort)
    actual = recovery_profile(report, scan, cohort)
    assert actual == expected
    assert actual["network"]["pair_days"] == 8
    night = {h["hour"]: h for h in actual["network"]["night_onset"]}
    assert night[0]["onsets"] == 1


def test_category_demand_learns_available_sales_and_ignores_holdout():
    from scripts.model import category_demand_profile
    from datetime import timedelta
    report = {"holdout": {"origin": "2025-05-21"}}
    origin = date(2025,5,21)
    cohort = pl.DataFrame({"store_id":[1,1], "product_id":[1,2], "first_category_id":[1,2]})
    rows = []
    for day in range(-14,2):
        for product in (1,2):
            rows.append({"dt":origin+timedelta(days=day), "store_id":1, "product_id":product,
                         "observed_status":[0]*24 if product==1 else [1]*24,
                         "observed_sales":[float(10000 if day>0 else (h%3)*.1) if product==1 else 0. for h in range(24)]})
    history = pl.DataFrame(rows)
    p = category_demand_profile(report,history.lazy(),cohort)
    assert p["observations"] == 15*24
    assert p["method"] == "CatBoostRegressor"
    assert p["validation_mae"] is not None
    assert p["categories"][1]["observations"] == 0
    assert all(0 <= v < 1 for c in p["categories"] for day in c["rates"] for v in day)
    assert sum(p["categories"][1]["rates"][0]) > 0
