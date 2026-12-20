"""Внутренний сервис engine: принимает задачу обучения и запускает её отдельным процессом."""
from __future__ import annotations

import subprocess
import sys
import threading
import uuid
from datetime import date

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from . import config as cfg
from .storage import atomic_json, read_json

JOBS = cfg.ART / "jobs"


class Job(BaseModel):
    asof: date | None = None
    random_forest: bool | None = None


def create_worker() -> FastAPI:
    app = FastAPI(title="Fresh Stockout Radar, расчёт")
    lock = threading.Lock()
    active: subprocess.Popen | None = None
    JOBS.mkdir(parents=True, exist_ok=True)
    # Процесс не переживает перезапуск контейнера: такие задачи уже не завершатся.
    for path in JOBS.glob("*.json"):
        if read_json(path).get("state") == "running":
            atomic_json(path, {"state": "failed", "returncode": None})

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.post("/jobs", status_code=202)
    def submit(job: Job):
        nonlocal active
        with lock:
            if active and active.poll() is None:
                raise HTTPException(409, "Расчёт уже выполняется")
            job_id = uuid.uuid4().hex
            command = [sys.executable, "-m", "scripts.cli", "train"]
            if job.random_forest is not None:
                command.append("--random-forest" if job.random_forest else "--no-random-forest")
            if job.asof:
                command += ["--asof", job.asof.isoformat()]
            path = JOBS / f"{job_id}.json"
            atomic_json(path, {"state": "running"})
            with (JOBS / f"{job_id}.log").open("w") as handle:
                process = active = subprocess.Popen(
                    command, cwd=cfg.ROOT, stdout=handle, stderr=subprocess.STDOUT)

            def finish():
                code = process.wait()
                atomic_json(path, {"state": "failed" if code else "success", "returncode": code})

            threading.Thread(target=finish, daemon=True).start()
            return {"job_id": job_id}

    @app.get("/jobs/{job_id}")
    def status(job_id: str):
        path = JOBS / f"{job_id}.json"
        if not (len(job_id) == 32 and job_id.isalnum()) or not path.is_file():
            raise HTTPException(404, "Задача не найдена")
        result = read_json(path)
        if result["state"] == "failed":
            text = path.with_suffix(".log").read_text(encoding="utf-8", errors="replace")
            result["log_tail"] = text.splitlines()[-40:]
        return result

    return app
