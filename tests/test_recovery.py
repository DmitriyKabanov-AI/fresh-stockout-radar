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
        row("2025-06-19", 1, 1, {6: 1, 7: 1}),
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
    assert net["complete_episodes"] == 2 and net["mean_wait_hours"] == 1.5
    assert [c["id"] for c in profile["categories"]] == [3, 4]
    assert [s["id"] for s in profile["stores"]] == [1, 2]
