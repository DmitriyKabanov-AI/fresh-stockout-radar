"""Non-Docker tests for job-log streaming and bounded Spark heap."""
import contextlib
import io
import os
import signal
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

from scripts import engine


class ServiceTests(unittest.TestCase):
    def test_spark_master_replaces_python_process(self):
        env = {"SPARK_HOME": "/opt/spark", "SPARK_MASTER_HOST": "master-host"}
        with patch.dict(os.environ, env), patch.object(os, "execv") as execute:
            engine.start_spark_master()
        launcher = "/opt/spark/bin/spark-class"
        execute.assert_called_once_with(launcher, [
            launcher, "org.apache.spark.deploy.master.Master", "--host", "master-host",
            "--port", "7077", "--webui-port", "8080",
        ])

    def test_any_engine_service_exit_stops_siblings(self):
        with tempfile.TemporaryDirectory() as root:
            temp = Path(root) / "scratch"
            env = {"SPARK_HOME": "/opt/spark", "SPARK_LOCAL_DIRS": str(temp),
                   "SPARK_WORKER_HOST": "worker", "SPARK_WORKER_CORES": "4",
                   "SPARK_WORKER_MEMORY": "8g", "SPARK_MASTER_URL": "spark://master-host:7077"}
            for failed in range(3):
                children = [Mock() for _ in range(3)]
                for i, child in enumerate(children):
                    child.poll.return_value = 0 if i == failed else None
                with self.subTest(failed=failed), patch.dict(os.environ, env), \
                        patch.object(subprocess, "Popen", side_effect=children) as spawn, \
                        self.assertLogs("radar", level="ERROR"):
                    self.assertEqual(engine.serve_engine(), 1)
                self.assertTrue(temp.is_dir())
                worker, ml, spark = [call.args[0] for call in spawn.call_args_list]
                self.assertEqual(worker, ["/opt/spark/bin/spark-class", "org.apache.spark.deploy.worker.Worker",
                                          "--host", "worker", "--cores", "4", "--memory", "8g",
                                          "--webui-port", "8081", "spark://master-host:7077"])
                self.assertEqual(ml[:4], [sys.executable, "-m", "uvicorn", "scripts.engine:create_worker"])
                self.assertEqual(ml[-2:], ["--port", "8001"])
                self.assertEqual(spark, [sys.executable, "-m", "scripts.engine", "spark-service"])
                for i, child in enumerate(children):
                    self.assertEqual(child.terminate.call_count, int(i != failed))
                    child.wait.assert_called_once()

    def test_partial_start_failure_reaps_worker_and_restores_signals(self):
        worker = Mock()
        worker.poll.return_value = None
        worker.wait.side_effect = [subprocess.TimeoutExpired("worker", 8), -9]
        handlers = {sig: signal.getsignal(sig) for sig in (signal.SIGTERM, signal.SIGINT)}
        with tempfile.TemporaryDirectory() as root, \
                patch.dict(os.environ, {"SPARK_HOME": root, "SPARK_LOCAL_DIRS": root}), \
                patch.object(subprocess, "Popen", side_effect=[worker, OSError("launch failed")]):
            with self.assertRaisesRegex(OSError, "launch failed"):
                engine.serve_engine()
        worker.terminate.assert_called_once()
        worker.kill.assert_called_once()
        self.assertEqual(worker.wait.call_count, 2)
        for sig, previous in handlers.items():
            self.assertEqual(signal.getsignal(sig), previous)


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
