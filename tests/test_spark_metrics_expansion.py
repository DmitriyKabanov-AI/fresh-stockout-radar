"""Real Spark SQL test on tiny synthetic data (no dataset or ClickHouse)."""
import unittest
from pathlib import Path

import numpy as np
from scripts.metrics import classification
from scripts.storage import schema_statements
from spark.pipeline import CHECKED, METRICS_SQL, compare_rows, render_sql


class SparkMetricsTests(unittest.TestCase):
    def test_spark_sql_is_separate_from_clickhouse_init(self):
        self.assertEqual(METRICS_SQL.parent, Path(__file__).resolve().parents[1] / "db")
        statements = schema_statements()
        self.assertTrue(any("ml_model_metrics" in sql for sql in statements))
        self.assertTrue(all(sql.startswith("CREATE ") and "scored" not in sql for sql in statements))

    def test_bad_report_parameters(self):
        cost = {"fp": 1, "fn": 5, "threshold": 1 / 6}
        for change in ({"threshold": 1.1}, {"fn": -1}, {"fp": float("inf")}, {"fp": 0, "fn": 0}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                render_sql({"cost": {**cost, **change}, "prior": .5})
        for prior in (float("nan"), -.1, 1.1):
            with self.subTest(prior=prior), self.assertRaises(ValueError):
                render_sql({"cost": cost, "prior": prior})

    def test_duplicate_model_keys_are_rejected(self):
        model = {"key": "same", "metrics": {}}
        with self.assertRaisesRegex(RuntimeError, "повторяются"):
            compare_rows([], {"models": [model, model]})

    def test_sql_matches_python_including_ties_and_degenerate_cases(self):
        from pyspark.sql import SparkSession
        spark = SparkSession.builder.master("local[2]").appName("metric-regression").config(
            "spark.sql.shuffle.partitions", "4").config("spark.ui.enabled", "false").getOrCreate()
        spark.sparkContext.setLogLevel("ERROR")
        cost = {"fp": 1, "fn": 5, "threshold": 1/6}
        prior = .27
        examples = {
            "ties": ([0,1,1,0,1,0,0,1], [0,1, .2,.2, 1/6,1/6,.9,.9]),
            "always_no": ([0,1,0,1], [0,0,0,0]),
            "always_yes": ([0,1,0,1], [1,1,1,1]),
            "all_negative": ([0,0,0,0], [0,0,0,0]),
            "all_positive": ([1,1,1,1], [1,1,1,1]),
            "single_class_mixed_pred": ([1,1,1,1], [0,.15,.25,1]),
        }
        try:
            predictions, models = [], []
            for key, (y,p) in examples.items():
                models.append({"key": key, "metrics": classification(y,p,cost["threshold"],prior,cost["fp"],cost["fn"])})
                predictions.extend((key,int(a),float(b),float(cost["threshold"])) for a,b in zip(y,p))
            report = {"cost":cost,"prior":prior,"models":models}
            # Проверка мусорных данных в том же SQL-запросе, что и корректные примеры.
            predictions.extend([
                ("invalid", 2, .5, 1/6), ("invalid", 1, float("nan"), 1/6),
                ("invalid", 1, .2, .5), ("invalid", 0, None, 1/6),
                ("invalid", None, .2, 1/6), ("invalid", 0, -.01, 1/6),
            ])
            spark.createDataFrame(predictions, ["model","y","p","threshold"]).createOrReplaceTempView("scored")
            _, query = render_sql(report)
            rows = [r.asDict() for r in spark.sql(query).collect()]
            bad = next(r for r in rows if r["model"] == "invalid")
            self.assertEqual(bad["invalid"], 6)
            with self.assertRaisesRegex(RuntimeError, "недопустимые"):
                compare_rows([bad], {"models": [{"key": "invalid", "metrics": {}}]})
            gap, checked, unavailable = compare_rows([r for r in rows if r is not bad], report)
            self.assertEqual(len(checked), 35)
            self.assertFalse(unavailable)
            self.assertLess(gap, 1e-8)
            self.assertEqual(set(checked), set(CHECKED))
            print("35 Test metrics x",len(models),"models | max difference",gap,flush=True)
        finally:
            spark.stop()


if __name__ == "__main__":
    unittest.main()
