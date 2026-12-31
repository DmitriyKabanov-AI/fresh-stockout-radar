"""Повторное обучение на готовых признаках Spark.

Загрузку и подготовку выполняют отдельно через scripts.engine. Параметр asof
задаёт последний день прогноза. Без него engine использует последнюю дату данных.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from urllib.request import Request, urlopen

from airflow import DAG
from airflow.decorators import task
from airflow.exceptions import AirflowFailException
from airflow.models.param import Param
from airflow.operators.python import get_current_context
from airflow.sensors.base import PokeReturnValue

ENGINE = "http://engine:8001"


def call(path: str, body: dict | None = None) -> dict:
    data = None if body is None else json.dumps(body).encode()
    request = Request(ENGINE + path, data=data, headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=30) as response:
        return json.load(response)


@task
def start() -> str:
    params = get_current_context()["params"]
    return call("/jobs", {"asof": params.get("asof")})["job_id"]


@task.sensor(mode="reschedule")
def wait(job_id: str) -> PokeReturnValue:
    """Повторный опрос не запускает обучение и освобождает SequentialExecutor."""
    result = call(f"/jobs/{job_id}")
    if result["state"] == "failed":
        detail = "\n".join(result.get("log_tail") or []) or result.get("reason", "")
        raise AirflowFailException(f"Ошибка ML. См. models/artifacts/jobs/{job_id}.log\n{detail}")
    if result["state"] not in {"running", "success"}:
        raise AirflowFailException(f"Неизвестный статус задания {job_id}: {result['state']}")
    return PokeReturnValue(is_done=result["state"] == "success", xcom_value=job_id)


def training_dag(dag_id, year, *, schedule=None, interval=30, hours=6, retries=0, wait_id="wait"):
    with DAG(
        dag_id=dag_id,
        start_date=datetime(year, 1, 1, tzinfo=timezone.utc),
        schedule=schedule,
        is_paused_upon_creation=True if schedule else None,
        catchup=False,
        max_active_runs=1,
        tags=["retail", "spark", "ml"] if schedule else ["radar"],
        doc_md=__doc__,
        params={"asof": Param(None, type=["null", "string"], format="date",
                              description="Последний день прогноза. Пусто — последняя дата в данных.")},
    ) as dag:
        job = start.override(retries=retries, retry_delay=timedelta(minutes=1))()
        wait.override(task_id=wait_id, poke_interval=interval, timeout=hours * 3600)(job)
    return dag


fresh_stockout_radar = training_dag("fresh_stockout_radar", 2026, retries=2)
stockout_retrain = training_dag("stockout_retrain", 2025, interval=10, wait_id="train")
fresh_stockout_daily = training_dag(
    "fresh_stockout_daily", 2024, schedule="0 3 * * *", interval=20, hours=23,
    wait_id="train_score_monitor_from_notebook_features",
)
