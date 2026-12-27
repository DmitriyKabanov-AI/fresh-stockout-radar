import json
import tempfile
import unittest
from pathlib import Path

from scripts.repair_model_timing import analytics_seconds, repair

RUN = "ca259e1e" + "0" * 24
LOG = """12:27:03 ML: операционная аналитика, 30 горизонтов и профиль восстановления
12:44:38 ML: сохранение полного CSV и публикация метрик
12:44:38 Расчёт ca259e1e: данные до 2025-05-21, прогноз 2025-05-22 — 2025-06-20
"""


class RepairTiming(unittest.TestCase):
    def test_log(self):
        self.assertEqual(analytics_seconds(LOG, RUN), 1055)
        with self.assertRaises(ValueError):
            analytics_seconds(LOG, "other")
        self.assertEqual(analytics_seconds(LOG.replace("12:27:03", "23:59:55").replace("12:44:38", "00:00:05"), RUN), 10)

    def test_repair_idempotent_and_preserves_metrics(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            jobs = root / "jobs"
            jobs.mkdir()
            (jobs / "job.log").write_text(LOG, encoding="utf-8")
            (jobs / "job.json").write_text('{"state":"success"}', encoding="utf-8")
            report = {"run_id": RUN, "models": [{"metrics":{"cost_per_1000":260.88}}],
                      "holdout":{"planned": 100}, "stages":[
                          {"stage":"Запись метрик в ClickHouse","seconds":0.032}]}
            path = root / "report.json"
            path.write_text(json.dumps(report), encoding="utf-8")
            self.assertTrue(repair(path, jobs, dry_run=True))
            self.assertEqual(json.loads(path.read_text()), report)
            self.assertTrue(repair(path, jobs))
            new = json.loads(path.read_text())
            self.assertEqual(new["models"], report["models"])
            self.assertEqual(new["stages"][0]["seconds"], 1055)
            self.assertFalse(repair(path, jobs))
            self.assertEqual(json.loads(path.read_text()), new)
