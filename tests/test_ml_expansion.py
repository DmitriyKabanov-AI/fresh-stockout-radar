"""Focused regression tests. No real dataset or ClickHouse required."""
from __future__ import annotations

import csv
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pandas as pd
from sklearn import metrics as sk

from scripts.ml_metrics import (TABLE_COLUMNS, TEST_COLUMNS, comparison_row, confusion_extras,
                                clickhouse_rows, write_full_csv)
from scripts.ml_artifacts import write_parquet_tables


def report_fixture():
    counts = dict(tn=50, fp=10, fn=20, tp=20)
    metrics = {**counts, **confusion_extras(counts),
               "n":100, "cost_per_1000":1100., "sensitivity":.5, "specificity":50/60}
    return {
        "run_id": "test_ml_run", "dataset": "example", "revision": "test", "source": "demo",
        "target_window": "cycle", "holdout": {"origin": "2025-05-21", "last": "2025-06-20"},
        "cost": {"threshold": 1/6, "fp": 1, "fn": 5},
        "models": [
            {"key": "extra_trees", "name": "Extra Trees", "kind": "model", "champion": True,
             "metrics": metrics, "validation": dict(metrics), "train_seconds": .1,
             "size_bytes": 1000, "inference_ms_per_1000": 1.2},
            {"key": "never", "name": "Never", "kind": "baseline", "champion": False,
             "metrics": metrics, "validation": dict(metrics), "train_seconds": None,
             "size_bytes": None, "inference_ms_per_1000": None},
        ],
    }


class MetricsTests(unittest.TestCase):
    def test_confusion_extras(self):
        y = np.array([0]*60+[1]*40)
        flag = np.array([0]*50+[1]*10+[0]*20+[1]*20)
        counts = dict(tn=50, fp=10, fn=20, tp=20)
        d = confusion_extras(counts)
        self.assertEqual(len(d), 11)
        self.assertAlmostEqual(d["balanced_accuracy"], sk.balanced_accuracy_score(y, flag))
        self.assertAlmostEqual(d["macro_f1"], sk.f1_score(y, flag, average="macro"))
        self.assertAlmostEqual(d["kappa"], sk.cohen_kappa_score(y, flag))
        self.assertAlmostEqual(d["fpr"], 1/6)
        self.assertAlmostEqual(d["fnr"], .5)
        self.assertAlmostEqual(d["prevalence"], .4)
        self.assertIsNone(confusion_extras(dict(tn=2, fp=0, fn=0, tp=0))["balanced_accuracy"])
        self.assertIsNone(confusion_extras(dict(tn=2, fp=0, fn=0, tp=0))["fdr"])
        self.assertIsNone(confusion_extras(dict(tn=2, fp=0, fn=0, tp=0))["kappa"])

    def test_table_and_db_are_consistent(self):
        report = report_fixture()
        self.assertEqual(len(TABLE_COLUMNS), 39)
        self.assertEqual(len(TEST_COLUMNS), 35)
        self.assertEqual(tuple(comparison_row(report["models"][0])), TABLE_COLUMNS)
        rows = clickhouse_rows(report)
        self.assertEqual(len(rows), 2*(35*2+3))
        self.assertTrue(all(len(r)==17 for r in rows))
        self.assertEqual(len({(r[7],r[11],r[12]) for r in rows}), len(rows))
        self.assertEqual(next(r[13] for r in rows if r[7:8]==["extra_trees"] and r[11:13]==["test","fpr"]), 1/6)
        self.assertIsNone(next(r[13] for r in rows if r[7:8]==["never"] and r[11:13]==["resource","train_seconds"]))
        with tempfile.TemporaryDirectory() as d:
            f = write_full_csv(report, Path(d)/"full.csv")
            with f.open(encoding="utf-8-sig", newline="") as stream:
                data = list(csv.DictReader(stream))
            self.assertEqual(len(data), 2)
            self.assertEqual(len(data[0]), 43)
            self.assertEqual(data[0]["validation_cost"], "1100.0")

    def test_publication_matches_sql_schema(self):
        from scripts import storage
        statements = storage.schema_statements()
        self.assertTrue(any("CREATE TABLE IF NOT EXISTS" in q and "ml_model_metrics" in q for q in statements))
        report = report_fixture()
        class Client:
            saved = []
            def query(self, sql, parameters):
                from types import SimpleNamespace
                n = len(self.saved)
                return SimpleNamespace(result_rows=[(n,n)] if "uniqExact" in sql else [(n,)])
            def insert(self, table, rows, column_names):
                assert table == "ml_model_metrics"
                assert len(column_names) == 17
                self.saved = rows
        db = Client()
        @contextmanager
        def client():
            yield db
        with patch.object(storage, "clickhouse", client):
            self.assertEqual(storage.publish_model_metrics(report), 146)
            with self.assertRaises(RuntimeError):
                storage.publish_model_metrics(report)


class ArtifactsTests(unittest.TestCase):
    def test_sequential_parquet_and_atomic_failure(self):
        import pyarrow as pa
        import pyarrow.parquet as pq
        with tempfile.TemporaryDirectory() as d:
            f = Path(d)/"month.parquet"
            a = pa.table({"model":["a","a"], "p":[.3,.4]})
            b = pa.table({"model":["b"], "p":[.7]})
            write_parquet_tables(f, iter([a,b]))
            self.assertEqual(pq.read_table(f).to_pydict(), {"model":["a","a","b"], "p":[.3,.4,.7]})
            with self.assertRaises(ValueError):
                write_parquet_tables(f, [])
            self.assertEqual(pq.read_table(f).num_rows, 3)


class CandidateTests(unittest.TestCase):
    def test_new_registry_fit_calibrate_and_restore(self):
        from scripts import model, storage
        from scripts.model_candidates import EXTRA_MODELS, LinearCandidate, _logit
        self.assertEqual(len(model.MODELS), 10)
        self.assertEqual(len(model.BASELINES), 3)
        self.assertEqual(set(EXTRA_MODELS), {"decision_tree","sklearn_rf","extra_trees","sgd","gaussian_nb"})
        rng = np.random.default_rng(42)
        df = pd.DataFrame({
            col: rng.integers(1,5,700) if col in storage.IDS or col in LinearCandidate.onehot
            else rng.normal(size=700) for col in model.FEATURES
        })
        df["horizon"] = rng.integers(1,31,700)
        y = (df.sales_today + df.oos_today + rng.normal(size=len(df)) > 0).astype(int).to_numpy()
        enc = model.Encoder(df.iloc[:500])
        x = enc(df)
        x.loc[x.index[3], "sales_today"] = np.nan
        with tempfile.TemporaryDirectory() as td, patch.object(storage,"ITERATIONS",16), patch.object(storage,"THREADS",2):
            folder = Path(td)
            for key, cls in EXTRA_MODELS.items():
                with self.subTest(model=key):
                    fitted = cls().fit(x.iloc[:500], y[:500])
                    platt = model.Platt().fit(fitted.raw(x.iloc[500:600]), y[500:600])
                    p = fitted.raw(x.iloc[600:])
                    q = fitted.contributions(x.iloc[600:])
                    self.assertTrue(np.all(np.isfinite(p)))
                    self.assertTrue(np.all(np.isfinite(platt(p))))
                    self.assertEqual(q.shape, (100,len(model.FEATURES)))
                    self.assertTrue(np.all(np.isfinite(q)))
                    self.assertEqual(fitted.save(folder).name, model.FILES[key])
                    restored = model.restore_explainer(folder, key)
                    np.testing.assert_allclose(restored.raw(x.iloc[600:]),p)
                    np.testing.assert_allclose(restored.contributions(x.iloc[600:]),q)
                    if not isinstance(fitted, LinearCandidate):
                        trees=getattr(fitted.m,"estimators_",[fitted.m])
                        root=np.mean([t.tree_.value[0,0,1]/t.tree_.value[0,0,:].sum() for t in trees])
                        np.testing.assert_allclose(q.sum(1),_logit(p)-_logit(root),atol=1e-8)
                    score=model.classification(y[600:],platt(p),1/6,float(y[:500].mean()),1,5)
                    self.assertEqual(set(score),set(TEST_COLUMNS))

if __name__ == "__main__":
    unittest.main()
