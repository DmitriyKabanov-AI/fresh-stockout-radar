"""Small deterministic tests: run inside the project container (pytest)."""
from datetime import date, timedelta
from pathlib import Path
import tempfile
import unittest
import numpy as np
import pandas as pd
import polars as pl

from scripts import storage as c, model as m, low_memory as lm


def fixture(days=110):
    start = date(2025, 1, 1)
    rng = np.random.default_rng(42)
    rows = []
    for day in range(days):
        for store in range(4):
            for product in range(3):
                if store == 3 and day % 3 == 0:
                    continue
                r = {k: float(rng.random()) for k in c.NUMERIC}
                r.update({k: int(store % 2) for k in c.IDS})
                status = [int((day+store+product)%2 == 0 and hour>=12+product) for hour in range(24)]
                r.update(dt=start+timedelta(days=day), store_id=store, product_id=product,
                         profile=[.1]*24, observed_status=status,
                         observed_sales=[0. if s else .2 for s in status])
                rows.append(r)
    return pl.DataFrame(rows).with_columns(pl.col(c.IDS).cast(pl.Int32),
                                          pl.col(c.NUMERIC).cast(pl.Float32),
                                          pl.col("observed_status").cast(pl.List(pl.Int32)),
                                          pl.col("profile", "observed_sales").cast(pl.List(pl.Float32)))


class FullModeTests(unittest.TestCase):
    def setUp(self):
        self.old = c.FULL_DATASET, c.MIN_FREE_DISK_GB, c.ITERATIONS, c.THREADS, c.SGD_EPOCHS
        c.FULL_DATASET, c.MIN_FREE_DISK_GB, c.ITERATIONS, c.THREADS, c.SGD_EPOCHS = True, 0, 3, 2, 2

    def tearDown(self):
        c.FULL_DATASET, c.MIN_FREE_DISK_GB, c.ITERATIONS, c.THREADS, c.SGD_EPOCHS = self.old

    def test_full_targets(self):
        frame = fixture()
        first, last = frame["dt"].min(), frame["dt"].max()
        blocks = lm.date_blocks(frame.lazy(), first, last, 30)
        seen = set()
        for name in ("train", "calibration", "selection", "test"):
            lo, hi = blocks[name]
            part, available = m.full_training_block(frame.lazy(), lo, hi, hourly=name == "calibration")
            keys = set(zip(part.store_id, part.product_id, part.target_date))
            self.assertEqual(len(keys), len(part))
            self.assertFalse(seen.intersection(keys))
            seen.update(keys)
            self.assertTrue((part.dt < part.target_date).all())
            self.assertTrue(part.horizon.between(1, 30).all())
            self.assertEqual(available, frame.filter(pl.col("dt").is_between(lo, hi)).height)
            # All rows after the first observed date have a prior within 30 days.
            if name != "train":
                self.assertEqual(len(part), available)
        self.assertEqual(blocks["forecast"][1] - blocks["forecast"][0], timedelta(days=29))

    def test_stream_regression_matches_reference(self):
        y = np.array([0., .3, 5., 1., 0.])
        pred = np.array([2., .1, 3., 1., 0.])
        acc = lm.RegressionAccumulator()
        acc.add(y[:2], pred[:2])
        acc.add(y[2:], pred[2:])
        ref = m.mt.regression(y, pred)
        for key, value in ref.items():
            self.assertAlmostEqual(acc.metrics()[key], value)

    def test_checkpoint_and_publication_id(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data, art = root / "processed", root / "artifacts"
            features = data / "features"
            features.mkdir(parents=True)
            art.mkdir()
            (features / "a.parquet").write_bytes(b"fixture")
            with patch.multiple(c, ROOT=root, PROCESSED=data, ART=art):
                state, folder = lm.checkpoint({"source": "demo"}, "2025-01-01", True)
                weight = folder / m.FILES["catboost"]
                weight.write_bytes(b"model")
                lm.mark_fit(state, "catboost", weight, 1.0)
                recovered, same = lm.checkpoint({"source": "demo"}, "2025-01-01", True)
                self.assertEqual(same, folder)
                self.assertEqual(recovered["models"]["catboost"]["sha256"], lm.file_hash(weight))
                recovered["publication_started"] = True
                c.atomic_json(art / "full_pending.json", recovered)
                rotated, next_folder = lm.checkpoint({"source": "demo"}, "2025-01-01", True)
                self.assertNotEqual(next_folder, folder)
                self.assertEqual((next_folder / weight.name).read_bytes(), b"model")

    def test_cleanup_checks_both_periods(self):
        from unittest.mock import patch, MagicMock
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data, art = root / "data", root / "models/artifacts"
            raw, processed = data / "raw", data / "processed"
            folder = art / "run"
            for target in (raw, processed, data/"spark-temp", folder/"forecast"):
                target.mkdir(parents=True)
                (target / "temporary").write_bytes(b"1")
            model = {"files": {"catboost": "catboost.cbm"}, "refit": {"file": "forecast/catboost.cbm"}}
            c.atomic_json(folder / "model.json", model)
            for name in ("catboost.cbm", "forecast/catboost.cbm", "forecast/onset.cbm",
                         "forecast/duration.cbm", "model_metrics_full.csv", "forecast_metrics.csv",
                         "month_forecasts.parquet", "analytics_month.parquet", "recovery_profile.json"):
                (folder/name).write_bytes(b"1")
            c.atomic_json(art/"spark.json", {"quality": {"rows_valid": 1}, "hourly_rows": 1})
            report = {"run_id": "run", "training": {"full_dataset": True}, "warehouse": True}
            fake = MagicMock()
            fake.__enter__.return_value.query.return_value.result_rows = [[1]]
            with patch.multiple(c, ROOT=root, RAW=raw, PROCESSED=processed, DATA=data, ART=art,
                                CLEANUP_AFTER_SUCCESS=True), patch.object(c, "clickhouse", return_value=fake):
                with self.assertRaises(RuntimeError):
                    lm.finish_cleanup(report, {"run_id": "run"})
                self.assertTrue((raw/"temporary").is_file())
                lm.finish_cleanup(report, {"run_id": "run", "forecast": {"checked_metrics": ["n"]}})
                self.assertFalse((raw/"temporary").exists())
                self.assertTrue((folder/"analytics_month.parquet").is_file())
                self.assertTrue((art/"cleanup.json").is_file())

    def test_complete_research_small_fixture(self):
        from unittest.mock import patch
        frame = fixture(150)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = root / "data"
            processed = data / "processed"
            art = root / "models" / "artifacts"
            features = processed / "features"
            features.mkdir(parents=True)
            art.mkdir(parents=True)
            frame.write_parquet(features / "fixture.parquet")
            meta = dict(date_min=str(frame["dt"].min()), date_max=str(frame["dt"].max()),
                        source="demo", dataset="synthetic", revision=None, stages=[])
            with patch.multiple(c, ROOT=root, DATA=data, PROCESSED=processed, ART=art,
                                BACKTEST_FOLDS=1, CLEANUP_AFTER_SUCCESS=False):
                report = m.run(meta, publish=False, random_forest=True)
                self.assertEqual(len(report["models"]), 13)
                self.assertEqual(len(m.mt.TABLE_COLUMNS), 59)
                for row in report["models"]:
                    self.assertEqual(row["metrics"]["n"], report["splits"]["test"]["rows"])
                    self.assertEqual(row["forecast_metrics"]["n"], report["holdout"]["evaluated"])
                self.assertEqual(report["holdout"]["days"], 30)
                self.assertTrue((art / report["run_id"] / "analytics_month.parquet").is_file())
                self.assertFalse((art / "full_pending.json").exists())

    def test_all_candidates_save_restore(self):
        frame = fixture(80)
        part, _ = m.full_training_block(frame.lazy(), frame["dt"].min(), frame["dt"].max())
        x = m.Encoder(part)(part)
        y = part.target_any.to_numpy(int)
        old = c.PROCESSED
        with tempfile.TemporaryDirectory() as tmp:
            c.PROCESSED = Path(tmp)
            try:
                for key, cls in m.MODELS.items():
                    with self.subTest(key=key):
                        item = cls().fit(x, y)
                        pred = item.raw(x.iloc[:35])
                        item.save(Path(tmp))
                        again = m.restore_explainer(Path(tmp), key)
                        np.testing.assert_allclose(again.raw(x.iloc[:35]), pred, atol=1e-6)
                        self.assertTrue(np.isfinite(pred).all())
                        self.assertEqual(again.contributions(x.iloc[:5]).shape, (5, len(m.FEATURES)))
            finally:
                c.PROCESSED = old


if __name__ == "__main__":
    unittest.main()
