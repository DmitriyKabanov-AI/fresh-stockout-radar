"""Проверка сохранённого закрытого месяца без Spark и ClickHouse."""
from datetime import date, timedelta
import polars as pl
import pytest
from scripts import storage, model


def test_calendar_plan(monkeypatch):
    monkeypatch.setattr(storage, "TARGET_WINDOW", "open")
    first, last = date(2023, 6, 5), date(2025, 7, 20)
    p = model.plan_blocks(first, last)
    assert p["test"] == (date(2025, 6, 21), last)
    train = (p["train"][1] - first).days + 1
    cal = (p["selection"][1] - p["calibration"][0]).days + 1
    assert abs(train - 8*cal) <= 5
    monkeypatch.setattr(storage, "TARGET_WINDOW", "cycle")
    assert model.plan_blocks(first, last)["test"][1] == last


def test_configured_month_24_hours(monkeypatch):
    monkeypatch.setattr(storage, "TARGET_WINDOW", "cycle")
    monkeypatch.setattr(storage, "FORECAST_END", "2025-06-20")
    meta = {"source": "real", "date_max": "2025-07-20"}
    end = model.evaluation_date(meta)
    assert end == date(2025, 6, 20)
    blocks = model.plan_blocks(date(2023, 6, 5), end)
    assert blocks["selection"][1] == date(2025, 5, 21)
    assert blocks["test"] == (date(2025, 5, 22), date(2025, 6, 20))
    assert storage.forecast_hours() == list(range(24))
    assert model.evaluation_date(meta, "2025-07-01") == date(2025, 7, 1)
    with pytest.raises(ValueError):
        model.evaluation_date(meta, "2025-07-21")


def test_saved_month_and_unknown_fact(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, "ART", tmp_path)
    folder = tmp_path / "test"
    folder.mkdir()
    report = {"run_id":"test", "asof":"2025-01-30", "target_date":"2025-01-31", "champion":"catboost"}
    rows = [{"store_id":i, "product_id":3, "first_category_id":2} for i in [1,2]]
    pl.DataFrame([
        {"store_id":i,"product_id":3,"first_category_id":2,"horizon":h,
         "p":p,"y":1 if i==1 else None,"model":"catboost"}
        for h in range(1,31) for i,p in [(1,.8),(2,.2)]
    ]).write_parquet(folder/"month_forecasts.parquet")
    result = storage.forecast(report, rows, 30, .5, "category")
    assert result["target_date"] == "2025-03-01"
    assert result["summary"]["expected"] == pytest.approx(1)
    assert result["summary"]["expected_pair_days"] == pytest.approx(30)
    assert result["summary"]["evaluated"] == result["summary"]["actual"] == result["summary"]["tp"] == 1
    assert result["summary"]["matched_expected"] == pytest.approx(.8)
    assert result["summary"]["correct"] == 1 and result["summary"]["tn"] == 0
    assert result["groups"][0]["mean_risk"] == pytest.approx(.5)
    unknown = storage.forecast(report, rows[1:], 7, .1, "store")
    assert unknown["summary"]["actual"] is None and unknown["summary"]["matched_expected"] is None
    assert unknown["summary"]["alerts"] == 1
    empty = storage.forecast(report, [], 7, .1, "product")
    assert empty["groups"] == [] and len(empty["daily"]) == 7


def test_calendar_dashboard_rejects_old_cycle_report(tmp_path, monkeypatch):
    from fastapi import HTTPException
    from scripts.api import load_report
    monkeypatch.setattr(storage, "ART", tmp_path)
    monkeypatch.setattr(storage, "TARGET_WINDOW", "cycle")
    report = {"schema_version": storage.SCHEMA_VERSION, "target_window": "cycle",
              "feature_window_version": 2}
    storage.atomic_json(tmp_path / "report.json", report)
    with pytest.raises(HTTPException) as exc:
        load_report()
    assert exc.value.status_code == 503
    report["feature_window_version"] = storage.FEATURE_WINDOW_VERSION
    storage.atomic_json(tmp_path / "report.json", report)
    assert load_report() == report
