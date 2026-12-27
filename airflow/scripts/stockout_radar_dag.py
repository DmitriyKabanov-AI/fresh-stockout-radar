"""Повторное обучение и прогноз по уже подготовленным признакам.

Загрузку и Spark запускает ноутбук 01 или команда scripts.engine all.
Датасет статичен, поэтому расписания нет: запуск вручную, дата — параметр asof.
"""
from __future__ import annotations

import json
import urllib.request
from datetime import datetime, timedelta

from airflow.decorators import dag, task
from airflow.exceptions import AirflowFailException
from airflow.models.param import Param
from airflow.sensors.base import PokeReturnValue

ENGINE = "http://engine:8001"


def call(path: str, body: dict | None = None) -> dict:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(ENGINE + path, data=data,
                                     headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


@dag(dag_id="fresh_stockout_radar", schedule=None, start_date=datetime(2026, 1, 1),
     catchup=False, max_active_runs=1, tags=["radar"], doc_md=__doc__,
     params={"asof": Param(None, type=["null", "string"], format="date",
                           description="Дата расчёта. Пусто — последняя в данных.")})
def fresh_stockout_radar():
    @task(retries=2, retry_delay=timedelta(minutes=1))
    def start(params: dict | None = None) -> str:
        return call("/jobs", {"asof": (params or {}).get("asof")})["job_id"]

    @task.sensor(poke_interval=30, timeout=6 * 3600, mode="reschedule")
    def wait(job_id: str) -> PokeReturnValue:
        result = call(f"/jobs/{job_id}")
        if result["state"] == "failed":
            raise AirflowFailException("\n".join(result["log_tail"]))
        return PokeReturnValue(is_done=result["state"] == "success")

    wait(start())


fresh_stockout_radar()
