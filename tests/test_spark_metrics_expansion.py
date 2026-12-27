"""Real Spark SQL test on tiny synthetic data (no dataset or ClickHouse)."""
import logging
import os
import unittest

import numpy as np
from scripts.metrics import classification
from spark.metrics import render_sql, compare_rows, CHECKED


class SparkMetricsTests(unittest.TestCase):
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
            spark.createDataFrame(predictions, ["model","y","p","threshold"]).createOrReplaceTempView("scored")
            _, query = render_sql(report)
            rows = [r.asDict() for r in spark.sql(query).collect()]
            gap, checked, unavailable = compare_rows(rows, report)
            self.assertEqual(len(checked), 35)
            self.assertFalse(unavailable)
            self.assertLess(gap, 1e-8)
            self.assertEqual(set(checked), set(CHECKED))
            print("35 Test metrics x",len(models),"models | max difference",gap,flush=True)
        finally:
            spark.stop()


if __name__ == "__main__":
    unittest.main()
