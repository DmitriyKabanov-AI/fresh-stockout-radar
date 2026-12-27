"""Non-Docker tests for job-log streaming and bounded Spark heap."""
import contextlib
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

from scripts import engine


class ProgressTests(unittest.TestCase):
    def test_log_cursor_partial_line(self):
        with tempfile.TemporaryDirectory() as d, patch.object(engine, "JOBS", Path(d)):
            job = "a"*32
            path = Path(d)/f"{job}.log"
            path.write_bytes("первая\nчаст".encode())
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                cursor = engine._read_new_log(job, 0)
                self.assertEqual(cursor, len("первая\n".encode()))
                self.assertEqual(engine._read_new_log(job, cursor), cursor)
                with path.open("ab") as f:
                    f.write("ь\n".encode())
                self.assertEqual(engine._read_new_log(job, cursor), path.stat().st_size)
            self.assertEqual(output.getvalue(), "первая\nчасть\n")

    def test_watch_existing_job_success(self):
        job = "b"*32
        response = Mock()
        response.json.return_value = {"state":"success"}
        with tempfile.TemporaryDirectory() as d, patch.object(engine, "JOBS", Path(d)), patch("requests.get", return_value=response):
            (Path(d)/f"{job}.log").write_text("fit complete\n", encoding="utf-8")
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(engine.watch_ml(job), job)
            self.assertIn("fit complete", output.getvalue())
            self.assertIn("SUCCESS", output.getvalue())

    def test_spark_memory_cap(self):
        env = {"RADAR_ETL_SPARK_MASTER":"local[8]", "RADAR_ETL_DRIVER_MEMORY":"24g",
               "RADAR_ETL_SHUFFLE_PARTITIONS":"256","RADAR_ETL_WRITE_PARTITIONS":"256"}
        with patch.dict(os.environ,env), patch.object(engine,"read_cgroup",return_value={"memory.max":str(22*2**30)}):
            result = engine.job_environment()
            self.assertEqual(result["SPARK_DRIVER_MEMORY"], "16896m")
            self.assertEqual(result["RADAR_ETL_REQUESTED_DRIVER_MEMORY"], "24g")
            self.assertIn("--driver-memory 16896m",result["PYSPARK_SUBMIT_ARGS"])

    def test_respect_smaller_requested_heap(self):
        env = {"RADAR_ETL_SPARK_MASTER":"local[8]", "RADAR_ETL_DRIVER_MEMORY":"14g",
               "RADAR_ETL_SHUFFLE_PARTITIONS":"256","RADAR_ETL_WRITE_PARTITIONS":"256"}
        with patch.dict(os.environ,env), patch.object(engine,"read_cgroup",return_value={"memory.max":str(22*2**30)}):
            self.assertEqual(engine.job_environment()["SPARK_DRIVER_MEMORY"], "14g")


if __name__ == "__main__":
    unittest.main()
