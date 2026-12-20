"""Проверки сценария без обращения к рабочим данным."""
from datetime import date, timedelta

import polars as pl
import pytest

from scripts import scenario


def test_available_labels_only(tmp_path, monkeypatch):
    monkeypatch.setattr(scenario.cfg, "PROCESSED", tmp_path)
    root = tmp_path / "features"
    root.mkdir()
    d = date(2025, 6, 30)
    df = pl.DataFrame({
        "target_date": [d - timedelta(days=i) for i in [-1, 0, 1, 56, 57, 2, 3]],
        "store_id": [1] * 6 + [2], "product_id": [3] * 7,
        "target_open_any": [1, 1, 0, 1, 0, None, 1],
        "target_cycle_any": [1, 1, 1, 0, 0, None, 1],
    })
    df.write_parquet(root / "test.parquet")
    active = [{"store_id": 1, "product_id": 3}]
    for window in ["cycle", "open"]:
        result = scenario.read_profiles({"asof": str(d), "target_window": window}, active)
        assert list(result) == [(1, 3)]
        assert sum(x[0] for x in result[1, 3]) == 2
        assert sum(x[1] for x in result[1, 3]) == 1
        assert result[1, 3][d.weekday()] == ([1, 0] if window == "cycle" else [1, 1])


def test_horizon_and_coverage():
    report = {"run_id": "test", "asof": "2025-01-30", "target_date": "2025-01-31"}
    rows = [{"store_id": i, "product_id": 0, "probability": p, "first_category_id": 2}
            for i, p in enumerate([.8, .2])]
    profiles = {(0, 0): [[1, 0]] * 7, (1, 0): [[1, 1]] * 6 + [[0, 0]]}
    one = scenario.forecast(report, rows, {}, 1, .2, "category")
    assert one["summary"]["alerts"] == 2
    assert one["groups"][0]["mean_risk"] == pytest.approx(.5)
    month = scenario.forecast(report, rows, profiles, 30, .1, "store")
    assert month["target_date"] == "2025-03-01"
    assert month["summary"]["pairs"] == 1 and month["summary"]["total"] == 2
    assert month["groups"][1]["mean_risk"] is None
    assert month["summary"]["expected"] == pytest.approx(.8 / 30)
    assert month["daily"][0]["expected"] == .8
    assert month["summary"]["expected_pair_days"] == pytest.approx(sum(.8/i for i in range(1, 31)))
    assert scenario.forecast(report, [], {}, 7, 0, "product")["groups"] == []


def test_weekday_and_smoothing():
    profile = [[2, 0], [2, 2]] + [[2, 0]] * 5
    curve = scenario.pair_curve(.3, profile, date(2025, 1, 6), 9)
    assert curve[1] == pytest.approx(.3 / 2 + (2 + 4/7) / 6 / 2)
    assert curve[8] == pytest.approx(.3 / 9 + (2 + 4/7) / 6 * 8 / 9)


def test_saved_profiles_survive_cleanup(tmp_path, monkeypatch):
    monkeypatch.setattr(scenario.cfg, "ART", tmp_path)
    monkeypatch.setattr(scenario.cfg, "PROCESSED", tmp_path / "removed")
    report = {"run_id": "test", "asof": "2025-01-30", "target_window": "cycle"}
    profiles = {(0, 0): [[7, 3]] * 7}
    with monkeypatch.context() as m:
        m.setattr(scenario, "read_profiles", lambda *_: profiles)
        scenario.save_profiles(report, [])
    assert scenario.load_profiles(report, []) == profiles
    with pytest.raises(FileNotFoundError):
        scenario.load_profiles({**report, "target_window": "open"}, [])
