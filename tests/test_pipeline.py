"""Сквозной тест: синтетика → Spark → модели → Spark SQL → API.

Запуск: docker compose run --rm --no-deps notebook python -m pytest -q tests
"""
from __future__ import annotations

from datetime import timedelta

import numpy as np
import pandas as pd
import pytest

from scripts import engine as cli, storage as cfg, model, storage, metrics as mt


@pytest.fixture(scope="module", autouse=True)
def isolated_project(tmp_path_factory):
    # Safe even if another test has already imported the application configuration.
    from spark import pipeline
    root = tmp_path_factory.mktemp("radar")
    data, models = root / "data", root / "models"
    art = models / "artifacts"
    with pytest.MonkeyPatch.context() as patch:
        for name, value in {
            "DATA": data, "RAW": data / "raw", "PROCESSED": data / "processed",
            "REFERENCE": data / "reference", "MODELS": models, "ART": art,
            "LOCK_FILE": art / ".pipeline.lock", "SPARK_STATE": root / "spark-state",
            "THREADS": 2, "ITERATIONS": 20, "INCLUDE_RANDOM_FOREST": False,
            "BACKTEST_FOLDS": 1, "TARGET_WINDOW": "cycle", "ONSET_SLOTS": 24,
            # Compose включает полный режим. Здесь проверяем строгое 80/10/10
            # и локальный Spark. Полный режим покрывает test_full_dataset_mode.
            "FULL_DATASET": False, "FAST_IN_MEMORY": False, "CLEANUP_AFTER_SUCCESS": False,
            "TRAIN_CAP": 3200, "EVAL_CAP": 600,
        }.items():
            patch.setattr(cfg, name, value)
        patch.setattr(pipeline, "DATA", data)
        patch.setattr(pipeline, "SPARK_STATE", cfg.SPARK_STATE)
        for key, value in {"SPARK_MASTER": "local[2]", "SPARK_DRIVER_MEMORY": "1250m",
                           "SPARK_SHUFFLE_PARTITIONS": "4", "SPARK_LOCAL_IP": "127.0.0.1"}.items():
            patch.setenv(key, value)
        yield


@pytest.fixture(scope="module")
def raw():
    data = model.generate_synthetic(stores=6, products=6, days=150)
    # Пропуск даты, точный дубль ключа и бракованная строка.
    gap = data[(data.store_id == 0) & (data.product_id == 100)].index[40]
    data = data.drop(index=gap)
    broken = data.iloc[[500]].assign(dt="2024-01-01")
    broken["hours_sale"] = [np.zeros(23)]
    data = pd.concat([data, data.iloc[[10]], broken], ignore_index=True)
    cfg.PROCESSED.mkdir(parents=True)
    data.to_parquet(cfg.PROCESSED / "synthetic.parquet", index=False)
    return data


@pytest.fixture(scope="module")
def report(raw):
    meta = cli.prepare("demo", publish=False)
    result = model.run(meta, publish=False)
    cli.verify()
    return result


@pytest.fixture(scope="module")
def clean(raw):
    good = raw[raw.hours_sale.map(len) == 24].drop_duplicates(["store_id", "product_id", "dt"])
    good = good.assign(dt=pd.to_datetime(good.dt).dt.date)
    return {(r.store_id, r.product_id, r.dt): r for r in good.itertuples(index=False)}


@pytest.fixture(scope="module")
def features(report):
    return pd.read_parquet(cfg.PROCESSED / "features")


def test_quality_counts(raw, report):
    q = storage.read_json(cfg.ART / "spark.json")["quality"]
    assert (q["rows_raw"], q["rows_invalid"], q["rows_duplicate"]) == (len(raw), 1, 1)
    assert q["rows_valid"] == len(raw) - 2
    assert q["series"]["with_gaps"] == 1
    assert sum(h["pairs"] for h in q["series"]["histogram"]) == q["series"]["pairs"] == 36


def test_eda_daily_all_hours(clean, report):
    eda = storage.read_json(cfg.ART / "eda.json")
    by_month = {}
    for (_, _, dt), row in clean.items():
        by_month.setdefault(dt.strftime("%Y-%m"), []).append(sum(row.hours_stock_status))
    for row in eda["monthly"]:
        expected = by_month[row["month"]]
        assert row["oos_hours"] == pytest.approx(np.mean(expected), abs=1e-4)
        assert row["oos_rate"] == pytest.approx(np.mean(np.asarray(expected) > 0), abs=1e-4)


def test_labels_match_bruteforce(clean, features):
    """Метка совпадает с часами 0…23 календарного дня t+1."""
    assert len(features) == len(clean)
    unknown = 0
    for r in features.itertuples(index=False):
        d1 = clean.get((r.store_id, r.product_id, r.dt + timedelta(days=1)))
        if d1 is None:
            assert pd.isna(r.target_any) and pd.isna(r.target_onset)
            unknown += 1
            continue
        cycle = list(d1.hours_stock_status)
        assert r.target_any == int(any(cycle))
        assert (pd.isna(r.target_onset) if 1 not in cycle else r.target_onset == cycle.index(1))
        assert r.target_hours == sum(cycle)
        assert r.label_end == r.dt + timedelta(days=1)
        assert list(r.target_status) == cycle
        assert list(r.target_hour_sales) == pytest.approx(list(d1.hours_sale))
    assert unknown == 36 + 1    # последний день ряда и строка перед пропуском


def test_features_use_only_past(clean, features):
    rng = np.random.default_rng(1)
    for r in features.iloc[rng.choice(len(features), 250, False)].itertuples(index=False):
        def past(n):
            rows = [clean.get((r.store_id, r.product_id, r.dt - timedelta(days=i))) for i in range(n)]
            return [x for x in rows if x is not None]
        sales = [sum(x.hours_sale) for x in past(28)]
        oos = [sum(x.hours_stock_status) for x in past(28)]
        assert r.sales_mean28 == pytest.approx(np.mean(sales), rel=1e-4)
        assert r.oos_rate28 == pytest.approx(np.mean([o > 0 for o in oos]), abs=1e-5)
        assert r.history_days == len(sales)
        assert len(r.profile) == 24
        lag = clean.get((r.store_id, r.product_id, r.dt + timedelta(days=1 - 7)))
        assert pd.isna(r.sales_lag7) if lag is None else \
            r.sales_lag7 == pytest.approx(sum(lag.hours_sale), rel=1e-4)


def test_blocks_do_not_leak(report):
    from datetime import date
    h = report["holdout"]
    assert set(report["splits"]) == {"train", "calibration", "test"}
    assert (date.fromisoformat(h["last"]) - date.fromisoformat(h["first"])).days == 29
    assert (date.fromisoformat(h["first"]) - date.fromisoformat(h["origin"])).days == 1
    splits = report["splits"]
    assert splits["calibration"]["end"] < splits["test"]["start"]
    assert splits["test"]["end"] == h["origin"]
    assert splits["train"]["rows"] == 8 * splits["calibration"]["rows"] == 8 * splits["test"]["rows"]
    assert h["calibration_parts"]["fit"]["rows"] == h["calibration_parts"]["selection"]["rows"] == splits["test"]["rows"] // 2
    assert h["refit"]["champion"] == report["champion"]
    assert h["refit"]["train"]["end"] < h["refit"]["calibration"]["start"]
    assert h["refit"]["calibration"]["end"] == h["origin"]
    assert h["last"] == h["latest_observed"]
    for row in report["models"]:
        assert row["metrics"]["n"] == splits["test"]["rows"]
        assert row["forecast_metrics"]["n"] == h["evaluated"]
        assert sum(d["tp"] for d in h["daily_by_model"][row["key"]]) == row["forecast_metrics"]["tp"]
    records = mt.clickhouse_rows(report)
    assert len(records) == 128 * len(report["models"])
    assert len(set((r[7], r[11], r[12]) for r in records)) == len(records)
    assert {str(r[5]) for r in records if r[11] == "forecast"} == {h["last"]}
    assert {str(r[5]) for r in records if r[11] == "test"} == {h["origin"]}
    assert report["splits"]["train"]["end"] < h["calibration_parts"]["fit"]["start"]
    assert h["calibration_parts"]["fit"]["end"] < h["calibration_parts"]["selection"]["start"]
    assert h["planned"] == 30 * report["summary"]["pairs"]
    for row in h["daily_by_model"].values():
        assert len(row) == 30
        assert sum(d["n"] for d in row) == h["evaluated"]
        assert all(d["tp"] + d["tn"] + d["fp"] + d["fn"] == d["n"] for d in row)
    assert report["backtest"]
    for fold in report["backtest"]:
        assert fold["train_end"] < fold["calibration_start"] <= fold["calibration_end"]
        assert fold["calibration_end"] < fold["start"] <= fold["end"] < splits["test"]["start"]


def test_complete_comparison(report):
    import csv
    folder = cfg.ART / report["run_id"]
    assert report["comparison"]["columns"] == len(mt.TABLE_COLUMNS) == 59
    rows = report["models"]
    assert report["comparison"]["test"]["duration_rows"] == report["splits"]["test"]["rows"]
    assert report["comparison"]["calibration"]["onset_rows"] <= report["holdout"]["calibration_parts"]["fit"]["rows"]
    metrics = {(r[7], r[11], r[12]): r[13] for r in mt.clickhouse_rows(report)}
    for row in rows:
        key = row["key"]
        assert set(row["numeric"]) == {*mt.REGRESSION_COLUMNS, *mt.DAILY_COLUMNS}
        for name in (*mt.REGRESSION_COLUMNS, *mt.DAILY_COLUMNS):
            split = "test" if name in mt.REGRESSION_COLUMNS else "forecast"
            assert np.isfinite(row["numeric"][name])
            assert metrics[key, split, name] == row["numeric"][name]
        if row["kind"] == "baseline":
            assert row["train_seconds"] == row["size_bytes"] == 0
            assert row["inference_ms_per_1000"] > 0
    best = next(row for row in rows if row["champion"])
    assert best["numeric"]["duration_mae"] == pytest.approx(report["duration"]["model"]["mae"])
    assert next(row for row in rows if row["key"] == "never")["metrics"]["precision"] is None
    for name in ("model_metrics_full.csv", "forecast_metrics.csv"):
        with (folder / name).open(encoding="utf-8-sig", newline="") as stream:
            exported = {r["model_key"]: r for r in csv.DictReader(stream)}
        assert set(exported) == {m["key"] for m in rows}
        assert all(all(row.values()) for row in exported.values())
        assert exported["never"]["precision"] == "н/о"
        assert exported["always"]["npv"] == "н/о"
        for row in rows:
            assert float(exported[row["key"]]["forecast_mae"]) == row["numeric"]["forecast_mae"]
    for key in ("duration_mae", "demand_mae", "onset_mae"):
        assert len({m["numeric"][key] for m in rows}) > 1


def test_future_features_do_not_change_plan(report):
    import polars as pl
    from datetime import date
    scan = model._scan()
    origin = date.fromisoformat(report["holdout"]["origin"])
    modified = scan.with_columns(
        pl.when(pl.col("dt") > origin).then(pl.lit(999999., dtype=pl.Float32)).otherwise(pl.col("sales_today")).alias("sales_today"),
        pl.when(pl.col("dt") > origin).then(pl.lit([1]*24, dtype=pl.List(pl.Int32))).otherwise(pl.col("observed_status")).alias("observed_status"),
    )
    assert model.forecast_grid(scan, origin).equals(model.forecast_grid(modified, origin))
    start, end = [date.fromisoformat(report["splits"]["train"][k]) for k in ("start", "end")]
    a, _ = model.training_block(scan, start, end, 100000)
    b, _ = model.training_block(modified, start, end, 100000)
    pd.testing.assert_frame_equal(a, b)
    assert a.label_end.max().date() <= end if hasattr(a.label_end.max(), "date") else a.label_end.max() <= end
    assert set(a.horizon).issubset(set(range(1,31)))


def test_champion_is_chosen_without_test(report):
    models = [m for m in report["models"] if m["kind"] == "model"]
    expected = set(model.MODELS) - (set() if cfg.INCLUDE_RANDOM_FOREST else {"random_forest"})
    assert {m["key"] for m in models} == expected
    assert len(models) == len(expected) and sum(m["champion"] for m in models) == 1
    best = next(m for m in models if m["champion"])
    assert best["validation"]["cost_per_1000"] == min(m["validation"]["cost_per_1000"] for m in models)


def test_priority_queue_uses_frozen_calibration(report):
    folder = cfg.ART / report["run_id"]
    meta = storage.read_json(folder / "model.json")
    assert report["cost"]["threshold"] == mt.cost_threshold(cfg.COST_FP, cfg.COST_FN)
    frame = pd.read_parquet(folder / "month_forecasts.parquet").dropna(subset=["y"])
    for row in report["models"]:
        if row["kind"] != "model":
            continue
        key = row["key"]
        cut = meta["priority_thresholds"][key]
        if cut is not None:
            assert row["test_priority"]["threshold"] == cut
        if row["champion"]:
            cut = meta["refit"]["priority_threshold"]
        part = frame[frame.model == key]
        assert row["forecast_priority"] == mt.priority_metrics(
            part.y.to_numpy(int), part.p.to_numpy(), cut, cfg.COST_FP, cfg.COST_FN)
        assert np.all(part.threshold == report["cost"]["threshold"])


def test_spark_sql_reproduces_table(report):
    check = storage.read_json(cfg.ART / "spark_metrics.json")
    for result in (check, check["forecast"]):
        assert result["max_difference"] < 1e-9 and len(result["rows"]) == len(report["models"])
        assert len(result["checked_metrics"]) == 35 and not result["unavailable_report_metrics"]


def test_forecast_is_consistent(report):
    rows = storage.read_json(cfg.ART / "predictions" / f"{report['run_id']}.json")
    assert len(rows) == report["summary"]["pairs"] == 36
    for r in rows:
        assert 0 <= r["probability"] <= 1 and sum(r["onset_dist"]) == pytest.approx(1, abs=1e-3)
        assert r["lost_demand"] <= r["demand_forecast"] + 1e-6
    curve = [p["pairs"] for p in report["day_curve"]]
    assert curve == sorted(curve)
    assert curve[-1] == pytest.approx(report["summary"]["expected_stockouts"])


def test_encoder_marks_unknown_ids(features):
    features = features.assign(horizon=1)
    encode = model.Encoder(features[features.store_id < 5])
    codes = encode(features)["store_id"]
    assert (codes[features.store_id == 5] == -1).all() and (codes[features.store_id < 5] >= 0).all()


def test_metrics_handle_empty_denominators():
    r = mt.classification([0, 1, 0, 1], np.zeros(4), 1 / 6, 0.5, 1, 5)
    assert r["precision"] is None and r["cost_per_1000"] == 2500


def test_api(report):
    from fastapi.testclient import TestClient

    from scripts.api import create_api
    http = TestClient(create_api())
    assert http.get("/status").json()["reported"] is True
    response = http.get("/report").json()
    assert response["run_id"] == report["run_id"]
    assert [m["numeric"] for m in response["models"]] == [m["numeric"] for m in report["models"]]
    assert http.get("/eda").json()["check"]["run_id"] == report["run_id"]
    page = http.get("/predictions", params={"city": 1, "limit": 5}).json()
    assert page["total"] == 6 and {r["city_id"] for r in page["rows"]} == {1}
    risks = [r["probability"] for r in
             http.get("/predictions", params={"sort": "probability"}).json()["rows"]]
    assert risks == sorted(risks, reverse=True)
    first = page["rows"][0]
    pair = http.get(f"/pairs/{first['store_id']}/{first['product_id']}").json()
    assert pair["history"][-1]["date"] == report["asof"]
    assert http.get("/pairs/999/999").status_code == 404
    assert sum(s["pairs"] for s in http.get("/stores").json()) == 36
    assert http.get("/predictions.csv").text.count("\n") == 37
    assert http.get("/predictions", params={"sort": "run_id"}).status_code == 422


def test_scenario_api(report):
    from fastapi.testclient import TestClient
    from scripts.api import create_api
    http = TestClient(create_api())
    page = http.get("/predictions", params={"observed_only": True, "sort": "oos_today"}).json()
    assert page["observed_stockouts"] == page["total"]
    assert page["observed_hours"] == sum(x["oos_today"] for x in page["rows"])
    assert all(x["oos_today"] > 0 for x in page["rows"])
    day = http.get("/scenario?days=1").json()
    assert day["summary"]["expected"] == pytest.approx(report["summary"]["expected_stockouts"])
    assert day["summary"]["alerts"] == report["summary"]["alerts"]
    assert day["method"] == "direct_ml" and day["summary"]["evaluated"] == 36
    for days in (7, 30):
        result = http.get(f"/scenario?days={days}&city=1&group_by=category&threshold=0").json()
        assert len(result["daily"]) == days
        assert result["summary"]["pairs"] == 6 == result["summary"]["alerts"]
        assert sum(g["expected"] for g in result["groups"]) == pytest.approx(result["summary"]["expected"])
    for query in ("days=0", "days=31", "threshold=1.1", "group_by=run_id"):
        assert http.get("/scenario?" + query).status_code == 422


def test_old_report_is_rejected(report):
    from fastapi.testclient import TestClient

    from scripts.api import create_api
    path = cfg.ART / "report.json"
    saved = path.read_text()
    try:
        storage.atomic_json(path, {"schema_version": 1})
        response = TestClient(create_api()).get("/report")
        assert response.status_code == 503 and "прежней версии" in response.json()["detail"]
    finally:
        path.write_text(saved)


def test_training_artifacts_live_with_report(report):
    folder = cfg.ART / report["run_id"]
    assert not (cfg.MODELS / report["run_id"]).exists()
    assert storage.read_json(folder / "model.json")["champion"] == report["champion"]
    assert (folder / "month_forecasts.parquet").stat().st_size > 0
    manifest = storage.read_json(folder / "model.json")
    assert set(manifest["files"]) == {m["key"] for m in report["models"] if m["kind"] == "model"}
    assert (folder / "model_metrics_full.csv").stat().st_size > 0
    assert (folder / manifest["refit"]["file"]).is_file()
    assert (folder / "forecast_metrics.csv").is_file()
    assert (folder / "forecast" / "onset.cbm").is_file()
    assert (folder / "forecast" / "duration.cbm").is_file()
    for name in (*manifest["files"].values(), "onset.cbm", "duration.cbm"):
        assert (folder / name).stat().st_size > 0


def test_dated_analytics(report, clean):
    """Факт на выбранный день, ML от фиксированного origin, одна дата во всех API."""
    from fastapi.testclient import TestClient
    from scripts.api import create_api
    http = TestClient(create_api())
    for h in (1, 7, 30):
        params = {"horizon": h, "threshold": 0.3}
        snapshot = http.get("/analytics", params=params)
        assert snapshot.status_code == 200
        snap = snapshot.json()
        scenario = http.get("/scenario", params={"days": h, "threshold": 0.3}).json()
        assert snap["target_date"] == scenario["target_date"]
        assert snap["summary"]["alerts"] == scenario["summary"]["alerts"]
        assert snap["summary"]["expected_stockouts"] == pytest.approx(scenario["summary"]["expected"])
        page = http.get("/predictions", params={**params, "limit": 200}).json()
        dashboard = snap["dashboard"]
        assert dashboard["trend"][-1]["date"] == snap["target_date"]
        assert dashboard["trend"][-1]["observed_hours"] == snap["observed_hours"]
        assert dashboard["trend"][-1]["alerts"] == snap["summary"]["alerts"]
        assert dashboard["trend"][-1]["loss_rate"] == pytest.approx(snap["summary"]["lost_demand"]/snap["summary"]["demand"])
        assert len(dashboard["trend"]) == min(h, 12)
        cats = dashboard["categories"]
        assert sum(sum(c["fact"]) for c in cats) == snap["summary"]["pairs"]
        assert sum(c["fact"][2] for c in cats) == snap["observed_stockouts"]
        # Наличие не зависит от порога предупреждений. Дефицит — факт,
        # риск — p >= 0.5 среди наблюдавшихся без дефицита.
        assert len(page["rows"]) == snap["summary"]["pairs"]
        for c in cats:
            matched = [r for r in page["rows"] if r["first_category_id"] == c["category_id"]]
            expected = [0, 0, 0, 0]
            for r in matched:
                v = r["oos_today"]
                expected[3 if v is None else 2 if v > 0 else 1 if r["probability"] >= .5 else 0] += 1
            assert c["fact"] == expected
        low = http.get("/analytics", params={"horizon": h, "threshold": 0}).json()
        high = http.get("/analytics", params={"horizon": h, "threshold": 1}).json()
        assert low["summary"]["alerts"] == low["summary"]["pairs"]
        assert low["dashboard"]["categories"] == high["dashboard"]["categories"] == cats
        assert [p["label"] for p in snap["day_curve"]] == [f"{h:02d}:00" for h in range(24)]
        for i, point in enumerate(snap["day_curve"]):
            assert sum(sum(c["forecast"][i]) for c in cats) == pytest.approx(snap["summary"]["pairs"])
            assert sum(c["forecast"][i][2] for c in cats) == pytest.approx(point["pairs"])
        stores = [s for s in dashboard["stores"] if s["category_id"] is None]
        assert sum(s["observed_hours"] for s in stores) == snap["observed_hours"]
        assert sum(s["observed_stockouts"] for s in stores) == snap["observed_stockouts"]
        assert sum(s["lost_demand"] for s in stores) == pytest.approx(snap["summary"]["lost_demand"])
        assert page["observed_pairs"] == snap["observed_pairs"]
        assert page["observed_stockouts"] == snap["observed_stockouts"]
        assert page["observed_hours"] == snap["observed_hours"]
        from datetime import date
        for row in page["rows"]:
            assert row["target_date"] == snap["target_date"]
            fact = clean.get((row["store_id"], row["product_id"], date.fromisoformat(row["target_date"])))
            assert row["oos_today"] == (sum(fact.hours_stock_status) if fact is not None else None)
            assert len(snap["day_curve"]) == 24
            assert 0 <= row["expected_hours"] <= 24

        assert sum(row["lost_demand"] for row in page["rows"]) == pytest.approx(snap["summary"]["lost_demand"])
        for path in ("/stores", "/products"):
            groups = http.get(path, params=params).json()
            assert sum(g["lost_demand"] for g in groups) == pytest.approx(snap["summary"]["lost_demand"])
        row = page["rows"][0]
        pair = http.get(f"/pairs/{row['store_id']}/{row['product_id']}", params=params).json()
        assert pair["prediction"]["target_date"] == snap["target_date"]
        assert pair["history"][-1]["date"] <= snap["target_date"]
        assert snap["target_date"] in http.get("/predictions.csv", params=params).headers["Content-Disposition"]
    assert http.get("/analytics?horizon=31").status_code == 422


def test_optional_forest_and_spark(raw, report):
    meta = storage.read_json(cfg.ART / "spark.json")
    expanded = model.run(meta, publish=False, random_forest=True)
    check = cli.verify()
    by_key = {row["key"]: row for row in expanded["models"]}
    assert set(by_key) == {*model.MODELS, *model.BASELINES}
    assert by_key["random_forest"]["curves"]["pr"]
    assert by_key["random_forest"]["metrics"]["n"] == expanded["splits"]["test"]["rows"]
    assert (cfg.ART / expanded["run_id"] / "random_forest.ubj").stat().st_size > 0
    assert check["run_id"] == expanded["run_id"] and check["max_difference"] <= check["tolerance"]
    assert check["forecast"]["max_difference"] <= check["tolerance"]
