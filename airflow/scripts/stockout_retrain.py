"""Ручное повторное обучение на ранее подготовленных признаках Spark."""
from datetime import datetime, timedelta, timezone

from airflow.decorators import dag, task


@dag(dag_id="stockout_retrain", start_date=datetime(2025, 1, 1, tzinfo=timezone.utc),
     schedule=None, catchup=False, max_active_runs=1, tags=["radar"])
def stockout_retrain():
    @task(execution_timeout=timedelta(hours=6), retries=0)
    def train():
        import time

        import requests

        url = "http://engine:8001/jobs"
        ticket = requests.post(url, json={}, timeout=30)
        ticket.raise_for_status()
        job_id = ticket.json()["job_id"]
        while True:
            result = requests.get(f"{url}/{job_id}", timeout=30)
            result.raise_for_status()
            status = result.json()
            if status["state"] == "success":
                return job_id
            if status["state"] == "failed":
                raise RuntimeError("Обучение не завершилось. См. журнал " + job_id)
            time.sleep(10)

    train()


stockout_retrain()
