"""Оркестрация, команды, ML worker и изолированные Spark jobs."""
from __future__ import annotations

import argparse
import collections
import datetime
import decimal
import hmac
import json
import logging
import math
import os
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.util import find_spec
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from . import low_memory as lm
from .low_memory import read_cgroup
from . import storage
from .storage import atomic_json, read_json

cfg = storage

log = logging.getLogger("radar")


# ── Команды конвейера ───────────────────────────────────────────────
def prepare(mode: str = "real", publish: bool = True) -> dict:
    """Spark: проверка, факты, признаки. Затем загрузка фактов в ClickHouse."""
    from spark.pipeline import prepare as run

    with storage.pipeline_lock():
        lm.check_disk(cfg.ROOT, cfg.MIN_FREE_DISK_GB if cfg.FULL_DATASET else 0)
        log.info("Spark ETL: начало подготовки, mode=%s", mode)
        (cfg.ART / "prepare_incomplete").touch()
        meta = run(mode)
        if publish:
            tables = [("daily", meta["quality"]["rows_valid"])]
            if not cfg.FAST_IN_MEMORY:
                tables.insert(0, ("hourly", meta["hourly_rows"]))
            meta["hourly_published"] = not cfg.FAST_IN_MEMORY
            for table, rows in tables:
                probe = lm.StageProbe(cfg.ROOT)
                started = time.perf_counter()
                log.info("ClickHouse: начало публикации %s (%s строк)", table, f"{rows:,}")
                try:
                    storage.publish_facts(table, rows)
                    resources = probe.take()
                finally:
                    probe.close()
                meta["stages"].append({
                    "stage": f"Загрузка {table} в ClickHouse", "kind": "storage",
                    "expression": f"EXCHANGE TABLES {table} AND {table}_stage",
                    "inputs": f"processed/{table}", "output": f"{storage.DATABASE}.{table}",
                    "rows": rows, "seconds": round(time.perf_counter() - started, 3), "resources": resources})
            storage.atomic_json(cfg.ART / "spark.json", meta)
            if cfg.FULL_DATASET:
                import shutil
                hourly = cfg.PROCESSED / "hourly"
                if hourly.is_dir() and not hourly.is_symlink():
                    shutil.rmtree(hourly)
        (cfg.ART / "prepare_incomplete").unlink(missing_ok=True)
    return meta


def train(asof: str | None = None, publish: bool = True, random_forest: bool | None = None) -> dict:
    from .model import run

    path = cfg.ART / "spark.json"
    if (cfg.ART / "prepare_incomplete").exists():
        raise RuntimeError("Предыдущий prepare не завершён; повторите prepare.")
    if not path.is_file():
        raise RuntimeError("Нет признаков Spark. Сначала выполните prepare.")
    meta = storage.read_json(path)
    if "quality" not in meta or meta.get("feature_window_version") != cfg.FEATURE_WINDOW_VERSION:
        raise RuntimeError("Признаки посчитаны прежней версией проекта. Повторите prepare.")
    if meta["target_window"] != cfg.TARGET_WINDOW:
        raise RuntimeError(f"Признаки посчитаны для TARGET_WINDOW={meta['target_window']}, "
                           f"сейчас {cfg.TARGET_WINDOW}. Повторите prepare.")
    with storage.pipeline_lock():
        return run(meta, asof=asof, publish=publish, random_forest=random_forest)


def _latest_job_id() -> str | None:
    files = sorted(JOBS.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    return files[0].stem if files else None


def _job_id(job: str | None) -> str:
    job = job or _latest_job_id()
    if not job or not re.fullmatch(r"[0-9a-f]{32}", job):
        raise RuntimeError("Нет задачи ML или неверный job_id. Сначала выполните submit.")
    return job


def _read_new_log(job: str, offset: int) -> int:
    """Shared models volume: stream log written by ML worker, including legacy worker.
    Read only complete lines; an unterminated last line is retried next poll.
    """
    path = JOBS / f"{job}.log"
    if not path.is_file():
        return offset
    with path.open("rb") as stream:
        stream.seek(offset)
        chunk = stream.read(1024 * 1024)
        boundary = chunk.rfind(b"\n") + 1
        if boundary:
            print(chunk[:boundary].decode("utf-8", errors="replace"), end="", flush=True)
            return offset + boundary
        return offset


def watch_ml(job: str | None = None, timeout: int = 7 * 24 * 3600) -> str:
    """Attach to an existing job without starting another training."""
    import requests

    job = _job_id(job)
    base = os.getenv("ENGINE_URL", "http://engine:8001").rstrip("/")
    print(f"ML job: {job} | наблюдение (Ctrl+C отключает только наблюдатель)", flush=True)
    started = time.monotonic()
    deadline = started + timeout
    last_heartbeat, offset, failures = started - 30, 0, 0
    interval = max(10, int(os.getenv("RADAR_PROGRESS_SECONDS", "30")))
    while time.monotonic() < deadline:
        offset = _read_new_log(job, offset)
        try:
            response = requests.get(f"{base}/jobs/{job}", timeout=15)
            response.raise_for_status()
            state = response.json()
            failures = 0
        except requests.RequestException as exc:
            failures += 1
            if failures >= 12:
                raise RuntimeError(f"Связь с worker потеряна. job={job}; проверьте engine, затем watch --job-id {job}") from exc
            print(f"ML: worker временно недоступен ({exc.__class__.__name__}); повтор через 5 с.", flush=True)
            time.sleep(5)
            continue
        if state["state"] in {"success", "failed"}:
            # The worker process has already closed the file; drain remaining bytes.
            while True:
                new_offset = _read_new_log(job, offset)
                if new_offset == offset:
                    break
                offset = new_offset
            if state["state"] == "failed":
                details = state.get("diagnostics", {})
                raise RuntimeError(f"ML job {job} failed: {details}\n" + "\n".join(state.get("log_tail", [])))
            print(f"ML job {job}: SUCCESS", flush=True)
            return job
        now = time.monotonic()
        if now - last_heartbeat >= interval:
            age = int(now - started)
            progress = state.get("diagnostics") or {}
            memory = progress.get("memory.current") or progress.get("memory.usage_in_bytes")
            mem = f" | engine RAM {int(memory)/2**30:.1f} GiB" if memory and str(memory).isdigit() else ""
            print(f"ML heartbeat: {state['state']} | наблюдение {age//60}м {age%60}с{mem}", flush=True)
            last_heartbeat = now
        time.sleep(3)
    raise TimeoutError(f"Истёк срок наблюдения. ML job {job} может работать; подключитесь командой watch --job-id {job}")


def submit(asof: str | None = None, timeout: int = 7 * 24 * 3600, *, random_forest: bool | None = None) -> str:
    """Отправляет ML в engine и показывает ход обучения в реальном времени."""
    import requests

    base = os.getenv("ENGINE_URL", "http://engine:8001").rstrip("/")
    print(f"ML: отправка задачи в engine; конец прогноза={asof or 'date_max'}", flush=True)
    response = requests.post(f"{base}/jobs", json={"asof": asof, "random_forest": random_forest}, timeout=30)
    if response.status_code == 409:
        raise RuntimeError("ML уже выполняется. Используйте python -m scripts.engine watch для подключения, не запускайте повторно.")
    response.raise_for_status()
    job = response.json()["job_id"]
    return watch_ml(job, timeout)


def print_status(job: str | None = None) -> None:
    """Read shared job state and Spark service state; never launches calculations."""
    selected = job or _latest_job_id()
    if selected:
        selected = _job_id(selected)
        state_file = JOBS / f"{selected}.json"
        if state_file.is_file():
            state = read_json(state_file)
            print(f"ML {selected}: {json.dumps(state, ensure_ascii=False)}", flush=True)
            path = state_file.with_suffix(".log")
            if path.exists():
                print("\n".join(path.read_text(encoding="utf-8", errors="replace").splitlines()[-30:]), flush=True)
        else:
            print(f"ML {selected}: файл состояния отсутствует", flush=True)
    else:
        print("ML: нет зарегистрированных задач", flush=True)
    if os.getenv("SPARK_JOB_URL"):
        try:
            print(f"Spark: {active_job() or 'idle'}", flush=True)
        except Exception as exc:
            print(f"Spark: недоступен ({exc})", flush=True)


def verify() -> dict:
    from spark.pipeline import verify as run
    with storage.pipeline_lock():
        report = storage.read_json(cfg.ART / "report.json")
        if not (cfg.PROCESSED / "scored_test.parquet").is_file() and (cfg.ART / "cleanup.json").is_file():
            marker = storage.read_json(cfg.ART / "cleanup.json")
            result = storage.read_json(cfg.ART / "spark_metrics.json")
            if marker["run_id"] == report["run_id"] == result["run_id"] and result.get("forecast"):
                log.info("Test уже очищен. Возвращаем сохранённый результат SQL, без повторного расчёта")
                return {**result, "cached_after_cleanup": True}
        probe = lm.StageProbe(cfg.ROOT)
        started = time.perf_counter()
        try:
            result = run()
            report["stages"] = [s for s in report.get("stages", []) if s["stage"] not in ("Сверка Spark SQL", "Очистка после сверки")]
            report["stages"].append({"stage": "Сверка Spark SQL", "kind": "spark",
                "expression": "Независимая сверка метрик Test и Forecast", "inputs": "scored_test, month_forecasts",
                "output": "spark_metrics.json", "rows": None, "seconds": round(time.perf_counter()-started, 3),
                "resources": probe.take()})
            if cfg.FULL_DATASET and cfg.CLEANUP_AFTER_SUCCESS:
                started = time.perf_counter()
                lm.finish_cleanup(report, result)
                report["stages"].append({"stage": "Очистка после сверки", "kind": "storage",
                    "expression": "Проверка артефактов → удаление временных данных", "inputs": "raw, processed, Spark temp",
                    "output": "Веса, метрики, артефакты интерфейса", "rows": None,
                    "seconds": round(time.perf_counter()-started, 3), "resources": probe.take()})
            storage.atomic_json(cfg.ART / "report.json", report)
        finally:
            probe.close()
    log.info("Spark SQL и отчёт совпадают, расхождение ML Test %.1e", result["max_difference"])
    if "forecast" in result:
        log.info("Spark SQL: отдельный прогноз совпадает, расхождение %.1e", result["forecast"]["max_difference"])
    return result


def demo(random_forest: bool | None = None) -> dict:
    """Полный расчёт на синтетике без ClickHouse, для разработки."""
    from .model import write_synthetic

    log.info("Синтетических строк: %s", write_synthetic())
    prepare("demo", publish=False)
    report = train(publish=False, random_forest=random_forest)
    verify()
    return report


def summary(report: dict) -> None:
    best = next(m for m in report["models"] if m["champion"])
    log.info("Расчёт %s: данные до %s, прогноз %s — %s", report["run_id"][:8], report["asof"],
             report["target_date"], report["holdout"]["last"])
    auc = best["metrics"]["roc_auc"]
    log.info("Рабочая модель %s, ML Test ROC-AUC %s, цена ошибок %.2f на 1000", best["name"],
             f"{auc:.4f}" if auc is not None else "—", best["metrics"]["cost_per_1000"])
    if "forecast_metrics" in best:
        fm = best["forecast_metrics"]
        log.info("Отдельный прогноз: %s фактов, цена ошибок %.2f на 1000",
                 fm["n"], fm["cost_per_1000"])


def spark_stage(stage: str) -> dict:
    """Jupyter отправляет задачи в engine. В тестах можно использовать локальный Spark."""
    if os.getenv("SPARK_JOB_URL"):
        return run_spark_job(stage)
    return {"prepare": prepare, "verify": verify}[stage]()


def _spark_class() -> str:
    """Найти spark-class без загрузки PySpark в управляющий процесс."""
    home = os.getenv("SPARK_HOME")
    if not home:
        spec = find_spec("pyspark")
        if not spec or not spec.origin:
            raise RuntimeError("Установите pyspark или задайте SPARK_HOME")
        home = os.environ["SPARK_HOME"] = str(Path(spec.origin).parent)
    return str(Path(home) / "bin" / "spark-class")


def start_spark_master() -> None:
    """Заменить текущий процесс мастером, чтобы сигналы tini доходили до JVM."""
    launcher = _spark_class()
    os.execv(launcher, [
        launcher, "org.apache.spark.deploy.master.Master",
        "--host", os.getenv("SPARK_MASTER_HOST") or "spark-master",
        "--port", "7077", "--webui-port", "8080",
    ])


def _stop_services(children: list[subprocess.Popen]) -> None:
    """Отправить SIGTERM всем службам сразу и ограничить общее время ожидания."""
    deadline = time.monotonic() + 8
    for child in children:
        if child.poll() is None:
            child.terminate()
    for child in children:
        try:
            child.wait(timeout=max(0, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


def serve_engine() -> int:
    """При выходе любой службы остановить остальные для перезапуска контейнера."""
    launcher = _spark_class()
    Path(os.getenv("SPARK_LOCAL_DIRS") or cfg.DATA / "spark-temp").mkdir(parents=True, exist_ok=True)
    commands = {
        "Spark Worker": [
            launcher, "org.apache.spark.deploy.worker.Worker",
            "--host", os.getenv("SPARK_WORKER_HOST") or "engine",
            "--cores", os.getenv("SPARK_WORKER_CORES") or "6",
            "--memory", os.getenv("SPARK_WORKER_MEMORY") or "18g",
            "--webui-port", "8081", os.getenv("SPARK_MASTER_URL") or "spark://spark-master:7077",
        ],
        "ML": [sys.executable, "-m", "uvicorn", "scripts.engine:create_worker",
               "--factory", "--host", "0.0.0.0", "--port", "8001"],
        "Spark jobs": [sys.executable, "-m", "scripts.engine", "spark-service"],
    }
    children = {}
    stop_signal = None

    def request_stop(signum, _frame):
        nonlocal stop_signal
        stop_signal = signum

    handlers = {sig: signal.signal(sig, request_stop) for sig in (signal.SIGTERM, signal.SIGINT)}
    try:
        for name, command in commands.items():
            if stop_signal is not None:
                break
            children[name] = subprocess.Popen(command)
        while stop_signal is None:
            for name, child in children.items():
                code = child.poll()
                if code is not None:
                    log.error("%s завершился с кодом %s. Останавливаем engine.", name, code)
                    return 1
            time.sleep(0.25)
        return 128 + stop_signal
    finally:
        try:
            _stop_services(list(children.values()))
        finally:
            for sig, previous in handlers.items():
                signal.signal(sig, previous)


def cli_main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("py4j").setLevel(logging.WARNING)
    parser = argparse.ArgumentParser(prog="scripts.engine", description=__doc__)
    parser.add_argument("command", choices=["spark-master", "serve-engine", "init-db", "download", "prepare", "train", "submit",
                                            "verify", "all", "demo", "analytics", "recovery", "watch", "status", "repair-timing"])
    parser.add_argument("--job-id", help="ID ML-задачи для status/watch; по умолчанию последняя")
    parser.add_argument("--asof", help="последняя дата отдельного 30-дневного прогноза ГГГГ-ММ-ДД (по умолчанию date_max)")
    parser.add_argument("--random-forest", action=argparse.BooleanOptionalAction, default=None,
                        help="включить XGBRF (10 обучаемых моделей вместо 9)")
    parser.add_argument("--dry-run", action="store_true", help="предварительный просмотр для repair-timing")
    args = parser.parse_args()

    if args.dry_run and args.command != "repair-timing":
        parser.error("--dry-run применяется только к repair-timing")
    if args.command == "spark-master":
        start_spark_master()
    elif args.command == "serve-engine":
        raise SystemExit(serve_engine())
    elif args.command == "repair-timing":
        with storage.pipeline_lock():
            repair(cfg.ART / "report.json", cfg.ART / "jobs", args.dry_run)
    elif args.command == "init-db":
        from .storage import migrate_run
        with storage.pipeline_lock():
            moved = migrate_run(cfg.ROOT)
            if moved:
                log.info("Модели перенесены в %s", moved)
        log.info("ClickHouse готов: %s", ", ".join(storage.ensure_schema()))
    elif args.command == "download":
        log.info("Загружено строк: %s", f"{storage.download_dataset()['rows']:,}")
    elif args.command in ("prepare", "verify"):
        spark_stage(args.command)
    elif args.command == "train":
        summary(train(args.asof, random_forest=args.random_forest))
    elif args.command == "analytics":
        from .model import materialize_analytics
        with storage.pipeline_lock():
            path = materialize_analytics(storage.read_json(cfg.ART / "report.json"))
            log.info("Срезы аналитики готовы: %s", path)
    elif args.command == "recovery":
        with storage.pipeline_lock():
            path = storage.materialize_recovery(storage.read_json(cfg.ART / "report.json"))
            log.info("Исторический профиль восстановления готов: %s", path)
    elif args.command == "submit":
        submit(args.asof, random_forest=args.random_forest)
    elif args.command == "watch":
        watch_ml(args.job_id)
    elif args.command == "status":
        print_status(args.job_id)
    elif args.command == "demo":
        summary(demo(args.random_forest))
    else:
        storage.download_dataset()
        spark_stage("prepare")
        submit(args.asof, random_forest=args.random_forest)
        spark_stage("verify")
        summary(storage.read_json(cfg.ART / "report.json"))





# Совместимый вызов прежней CLI-функции.
main = cli_main

# ── HTTP worker обучения ───────────────────────────────────────────────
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
            atomic_json(path, {**read_json(path), "state": "failed", "returncode": None, "reason": "engine restarted"})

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
            command = [sys.executable, "-u", "-m", "scripts.engine", "train"]
            if job.random_forest is not None:
                command.append("--random-forest" if job.random_forest else "--no-random-forest")
            if job.asof:
                command += ["--asof", job.asof.isoformat()]
            path = JOBS / f"{job_id}.json"
            before = read_cgroup()
            initial = {"state": "running", "started_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                       "asof": job.asof.isoformat() if job.asof else None, "random_forest": job.random_forest}
            atomic_json(path, initial)
            try:
                with (JOBS / f"{job_id}.log").open("w", encoding="utf-8") as handle:
                    process = active = subprocess.Popen(
                        command, cwd=cfg.ROOT, stdout=handle, stderr=subprocess.STDOUT,
                        env={**os.environ, "PYTHONUNBUFFERED": "1"}, start_new_session=True)
                    def disk_notice(line):
                        log.error("ML disk guard: %s", line)
                        with (JOBS / f"{job_id}.log").open("a", encoding="utf-8") as diagnostic:
                            diagnostic.write("\n" + line + "\n")
                    lm.watch_process(process, cfg.ROOT, cfg.MIN_FREE_DISK_GB if cfg.FULL_DATASET else 0,
                                     disk_notice)
                initial["pid"] = process.pid
                atomic_json(path, initial)
            except Exception:
                atomic_json(path, {**initial, "state": "failed", "reason": "cannot start child"})
                raise
            log.info("ML job %s started (PID %s)", job_id, process.pid)

            def finish():
                code = process.wait()
                after = read_cgroup()
                diagnostics = {"before": before, "after": after,
                               "oom_kill_increased": after.get("oom_kill", 0) > before.get("oom_kill", 0)}
                atomic_json(path, {**initial, "state": "failed" if code else "success", "returncode": code,
                                   "finished_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                                   "diagnostics": diagnostics})
                log.info("ML job %s finished (%s)", job_id, code)

            threading.Thread(target=finish, daemon=True).start()
            return {"job_id": job_id}

    @app.get("/jobs/{job_id}")
    def status(job_id: str):
        path = JOBS / f"{job_id}.json"
        if not re.fullmatch(r"[0-9a-f]{32}", job_id) or not path.is_file():
            raise HTTPException(404, "Задача не найдена")
        result = read_json(path)
        if result["state"] == "running":
            result["diagnostics"] = read_cgroup()
        if result["state"] == "failed":
            logfile = path.with_suffix(".log")
            text = logfile.read_text(encoding="utf-8", errors="replace") if logfile.exists() else ""
            result["log_tail"] = text.splitlines()[-40:]
        return result

    return app



# ── Клиент Spark jobs ───────────────────────────────────────────────
def _request(method, path, *, payload=None, params=None):
    url = os.getenv('SPARK_JOB_URL', 'http://engine:8002').rstrip('/') + path
    if params:
        url += '?' + urlencode(params)
    token = os.environ['SPARK_JOB_TOKEN']
    headers = {'Authorization': 'Bearer ' + token, 'Accept': 'application/json'}
    data = None
    if payload is not None:
        data = json.dumps(payload).encode('utf-8')
        headers['Content-Type'] = 'application/json'
    try:
        with urlopen(Request(url, data=data, headers=headers, method=method), timeout=30) as response:
            return json.load(response)
    except HTTPError as exc:
        try:
            detail = json.load(exc).get('error', '')
        except (ValueError, AttributeError):
            detail = exc.reason
        raise RuntimeError(f'Spark job service HTTP {exc.code}: {detail}') from exc


def active_job():
    return _request('GET', '/jobs/active')['active']


def run_spark_job(stage):
    ticket = _request('POST', '/jobs', payload={'stage': stage})
    job_id = ticket['id']
    print(f"Spark engine: {stage} | job {job_id[:8]} | {'started' if ticket['created'] else 'attached'}", flush=True)
    cursor = failures = 0
    started = last_heartbeat = time.monotonic()
    interval = max(10, int(os.getenv("RADAR_PROGRESS_SECONDS", "30")))
    while True:
        try:
            state = _request('GET', f'/jobs/{job_id}', params={'after': cursor})
            failures = 0
        except (URLError, TimeoutError, ConnectionError) as exc:
            failures += 1
            if failures >= 12:
                raise RuntimeError('Связь с engine не восстановилась. Проверьте контейнер; повторный запуск подключится к активной задаче, если она ещё работает.') from exc
            print(f'Связь с engine временно потеряна: {exc}; повтор через 5 с.', flush=True)
            time.sleep(5)
            continue
        for number, line in state['lines']:
            if number > cursor:
                print(line, flush=True)
                cursor = number
        now = time.monotonic()
        if now - last_heartbeat >= interval:
            print(f"Spark heartbeat: {stage} | {state['status']} | {int(now-started)} с", flush=True)
            last_heartbeat = now
        if state['status'] == 'succeeded':
            return state['result']
        if state['status'] == 'failed':
            print('Данные cgroup:', state['diagnostics'], flush=True)
            raise RuntimeError(state['error'])
        time.sleep(2)



# ── Внутренний Spark job service ───────────────────────────────────────────────
STAGES = {'prepare', 'verify'}
ACTIVE = {'queued', 'running'}


def job_environment():
    env = os.environ.copy()
    master = env['RADAR_ETL_SPARK_MASTER']
    memory = env['RADAR_ETL_DRIVER_MEMORY']
    if not re.fullmatch(r'local(?:\[(?:[1-9]\d*|\*)\])?', master):
        raise ValueError(f'Expected local Spark master, received {master!r}')
    if not re.fullmatch(r'[1-9]\d*[kKmMgGtT]', memory):
        raise ValueError('Invalid Spark driver memory')
    requested = memory
    info = read_cgroup()
    limit = info.get("memory.max") or info.get("memory.limit_in_bytes")
    if limit is not None and str(limit).isdigit() and 0 < int(limit) < 2**50:
        limit = int(limit)
        units = {"k": 1024, "m": 1024**2, "g": 1024**3, "t": 1024**4}
        requested_bytes = int(memory[:-1]) * units[memory[-1].lower()]
        safe = min(int(limit * .75), limit - 1024**3)
        safe_mib = safe // 1024**2
        if safe_mib < 512:
            raise ValueError("Лимит engine слишком мал для Spark; увеличьте ENGINE_MEM_LIMIT")
        if requested_bytes > safe_mib * 1024**2:
            memory = f"{safe_mib}m"
            print(f"Spark heap: запрошено {requested}, ограничено до {memory} (cgroup {limit/2**30:.1f} GiB, резерв вне JVM)", flush=True)
    env.update({
        'RADAR_ETL_REQUESTED_DRIVER_MEMORY': requested,
        'SPARK_MASTER': master,
        'SPARK_MASTER_URL': master,
        'SPARK_DRIVER_MEMORY': memory,
        'SPARK_DRIVER_HOST': 'engine',
        'SPARK_SHUFFLE_PARTITIONS': env['RADAR_ETL_SHUFFLE_PARTITIONS'],
        'SPARK_WRITE_PARTITIONS': env['RADAR_ETL_WRITE_PARTITIONS'],
        'PYSPARK_SUBMIT_ARGS': f'--driver-memory {memory} pyspark-shell',
        'PYTHONUNBUFFERED': '1',
    })
    # A Spark gateway from another process must not be inherited.
    env.pop('PYSPARK_GATEWAY_PORT', None)
    env.pop('PYSPARK_GATEWAY_SECRET', None)
    return env


class Jobs:
    def __init__(self):
        self.lock = threading.RLock()
        self.jobs = collections.OrderedDict()

    def active(self):
        with self.lock:
            for job in reversed(self.jobs.values()):
                if job['status'] in ACTIVE:
                    return {'id': job['id'], 'stage': job['stage'], 'status': job['status']}
            return None

    def submit(self, stage):
        if stage not in STAGES:
            raise ValueError('Unsupported stage')
        with self.lock:
            current = self.active()
            if current:
                if current['stage'] == stage:
                    return current['id'], False
                raise RuntimeError(f"Already running: {current['stage']}")
            job = {'id': uuid.uuid4().hex, 'stage': stage, 'status': 'queued',
                   'seq': 0, 'lines': collections.deque(maxlen=1800), 'result': None,
                   'error': None, 'diagnostics': {}}
            self.jobs[job['id']] = job
            while len(self.jobs) > 5:
                self.jobs.popitem(last=False)
            threading.Thread(target=self._run, args=(job,), daemon=True).start()
            return job['id'], True

    def _log(self, job, line):
        with self.lock:
            job['seq'] += 1
            job['lines'].append((job['seq'], line.rstrip()[-4000:]))
        print(f"Spark[{job['stage']}:{job['id'][:8]}] {line.rstrip()[-4000:]}", flush=True)

    def _run(self, job):
        before = read_cgroup()
        with self.lock:
            job['status'] = 'running'
        try:
            env = job_environment()
            with tempfile.TemporaryDirectory(prefix='radar-spark-job-') as tmp:
                result = Path(tmp) / 'result.json'
                # Separate Python + JVM for every stage. No dead gateway is reused.
                cmd = [sys.executable, '-u', '-m', 'scripts.engine', 'spark-stage', job['stage'], str(result)]
                with subprocess.Popen(cmd, cwd=env.get('PROJECT_ROOT', '/app'), env=env,
                                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                      text=True, encoding='utf-8', errors='replace', bufsize=1,
                                      start_new_session=True) as proc:
                    lm.watch_process(proc, cfg.ROOT, cfg.MIN_FREE_DISK_GB if cfg.FULL_DATASET else 0,
                                     lambda line: self._log(job, line))
                    for line in proc.stdout:
                        self._log(job, line)
                    code = proc.wait()
                after = read_cgroup()
                killed = after.get('oom_kill', 0) > before.get('oom_kill', 0)
                with self.lock:
                    job['diagnostics'] = {'before': before, 'after': after, 'exit_code': code, 'oom_kill_increased': killed}
                    if code == 0 and result.is_file():
                        job['result'] = json.loads(result.read_text(encoding='utf-8'))
                        if job['stage'] == 'verify':
                            try:
                                with storage.pipeline_lock():
                                    report = read_json(cfg.ART / "report.json")
                                    if report["run_id"] == job["result"]["run_id"] and not job["result"].get("cached_after_cleanup"):
                                        report["after_pipeline"] = lm.observation(cfg.ROOT)
                                        atomic_json(cfg.ART / "report.json", report)
                            except Exception:
                                log.exception("Не удалось записать замер после выхода Spark; результаты сохранены")
                        job['status'] = 'succeeded' 
                    else:
                        job['error'] = ('Зафиксирован OOM kill в cgroup engine. ' if killed else '') + f'Spark process exited with code {code}. See job logs.'
                        job['status'] = 'failed'
        except Exception as exc:
            self._log(job, f'{type(exc).__name__}: {exc}')
            after = read_cgroup()
            with self.lock:
                job['diagnostics'] = {'before': before, 'after': after,
                                      'oom_kill_increased': after.get('oom_kill', 0) > before.get('oom_kill', 0)}
                job['error'] = f'{type(exc).__name__}: {exc}'
                job['status'] = 'failed'

    def snapshot(self, job_id, after):
        with self.lock:
            job = self.jobs.get(job_id)
            if not job:
                return None
            return {k: job[k] for k in ('id', 'stage', 'status', 'result', 'error', 'diagnostics')} | {
                'lines': [[n, line] for n, line in job['lines'] if n > after], 'last_seq': job['seq']}


def create_handler(jobs, token):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            # Avoid printing every poll or any credential.
            pass

        def reply(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode('utf-8')
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def authorized(self):
            if hmac.compare_digest(self.headers.get('Authorization', '').encode('utf-8'), ('Bearer ' + token).encode('utf-8')):
                return True
            self.reply(401, {'error': 'Unauthorized'})
            return False

        def do_GET(self):
            url = urlsplit(self.path)
            if url.path == '/health':
                self.reply(200, {'ok': True})
                return
            if not self.authorized():
                return
            if url.path == '/jobs/active':
                self.reply(200, {'active': jobs.active()})
                return
            if re.fullmatch(r'/jobs/[0-9a-f]{32}', url.path):
                try:
                    offset = max(0, int(parse_qs(url.query).get('after', ['0'])[0]))
                except ValueError:
                    self.reply(400, {'error': 'Invalid log offset'})
                    return
                snapshot = jobs.snapshot(url.path.rsplit('/', 1)[-1], offset)
                self.reply(200 if snapshot else 404, snapshot or {'error': 'Job not found'})
                return
            self.reply(404, {'error': 'Not found'})

        def do_POST(self):
            if not self.authorized():
                return
            if urlsplit(self.path).path != '/jobs':
                self.reply(404, {'error': 'Not found'})
                return
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= 1024:
                    raise ValueError('Invalid request size')
                body = json.loads(self.rfile.read(size))
                if not isinstance(body, dict) or set(body) != {'stage'} or not isinstance(body['stage'], str):
                    raise ValueError('Expected stage only')
                job_id, created = jobs.submit(body['stage'])
                self.reply(202 if created else 200, {'id': job_id, 'created': created})
            except (ValueError, KeyError) as exc:
                self.reply(400, {'error': str(exc)})
            except RuntimeError as exc:
                self.reply(409, {'error': str(exc)})
    return Handler


def serve_spark_jobs():
    token = os.environ['SPARK_JOB_TOKEN']
    if not token:
        raise SystemExit('SPARK_JOB_TOKEN is required')
    job_environment()  # fail fast on invalid configuration
    server = ThreadingHTTPServer(('0.0.0.0', 8002), create_handler(Jobs(), token))
    print('Internal Spark job service ready on port 8002', flush=True)
    server.serve_forever()



# ── Изолированный процесс Spark ───────────────────────────────────────────────
def jsonable(value):
    if isinstance(value, dict):
        return {str(k): jsonable(v) for k, v in value.items()}
    if isinstance(value, (tuple, list)):
        return [jsonable(v) for v in value]
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, (str, bool, int, float)) or value is None:
        return value
    if isinstance(value, decimal.Decimal):
        return jsonable(float(value))
    if isinstance(value, (datetime.date, datetime.datetime)):
        return value.isoformat()
    if isinstance(value, Path):
        return str(value)
    if hasattr(value, 'tolist'):
        return jsonable(value.tolist())
    raise TypeError(f'Unsupported Spark result: {type(value).__name__}')


def run_spark_stage(stage, result_path):
    if stage not in {'prepare', 'verify'}:
        raise SystemExit('Unknown Spark stage')
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(message)s', datefmt='%H:%M:%S', force=True)
    logging.getLogger('py4j').setLevel(logging.WARNING)
    # The environment is already set by spark_job_service, before importing PySpark.
    print(f"Spark: {os.environ['SPARK_MASTER']} | driver={os.environ['SPARK_DRIVER_MEMORY']} | "
          f"shuffle={os.environ['SPARK_SHUFFLE_PARTITIONS']}", flush=True)
    result = prepare(mode=os.getenv('RADAR_MODE', 'real')) if stage == 'prepare' else verify()
    dest = Path(result_path)
    temp = dest.with_suffix('.tmp')
    temp.write_text(json.dumps(jsonable(result), ensure_ascii=False, allow_nan=False), encoding='utf-8')
    temp.replace(dest)


# ── Восстановление времени старого отчёта ──────────────────────────────────
STAGE = "Операционная аналитика"
START = "ML: операционная аналитика, 30 горизонтов и профиль восстановления"
END = "ML: сохранение полного CSV и публикация метрик"
CLOCK = re.compile(r"^(\d\d):(\d\d):(\d\d)\s+(.*)$")


def analytics_seconds(log: str, run_id: str) -> int:
    """Use one verified log for this report; HH:MM:SS has one-second resolution."""
    entries = []
    for line in log.splitlines():
        match = CLOCK.match(line)
        if match:
            hh, mm, ss = map(int, match.groups()[:3])
            if hh < 24 and mm < 60 and ss < 60:
                entries.append((hh * 3600 + mm * 60 + ss, match.group(4)))
    # The current worker's final summary identifies the completed report.
    summary = re.compile(r"^Расчёт " + re.escape(run_id[:8]) + r": данные до ")
    ends = [i for i, (_, msg) in enumerate(entries) if summary.match(msg)]
    starts = [i for i, (_, msg) in enumerate(entries) if msg == START]
    stops = [i for i, (_, msg) in enumerate(entries) if msg == END]
    if len(ends) != 1 or len(starts) != 1 or len(stops) != 1 or not starts[0] < stops[0] < ends[0]:
        raise ValueError("Лог не подтверждает единственный завершённый этап текущего run_id")
    elapsed = (entries[stops[0]][0] - entries[starts[0]][0]) % 86400
    if elapsed <= 0:
        raise ValueError("В логе отсутствует измеримое время")
    return elapsed


def matching_logs(jobs: Path, run_id: str):
    for path in jobs.glob("*.log"):
        state = path.with_suffix(".json")
        if not state.is_file() or cfg.read_json(state).get("state") != "success":
            continue
        try:
            yield path, analytics_seconds(path.read_text(encoding="utf-8", errors="replace"), run_id)
        except ValueError:
            continue


def repair(report_path: Path, jobs: Path, dry_run: bool = False):
    report = cfg.read_json(report_path)
    run_id = report["run_id"]
    stages = report["stages"]
    if any(row["stage"] == STAGE for row in stages):
        print(f"{run_id[:8]}: этап уже учтён; изменений нет")
        return False
    matches = list(matching_logs(jobs, run_id))
    if len(matches) != 1:
        raise RuntimeError(f"Нужно ровно одно успешное совпадение лога для {run_id[:8]}, найдено {len(matches)}; отчёт не изменён")
    path, seconds = matches[0]
    row = {
        "stage": STAGE,
        "kind": "ml",
        "expression": "30 горизонтов + профиль восстановления (время по сохранённому логу, точность до секунды)",
        "inputs": "месячный прогноз и обученные модели",
        "output": "analytics_month.parquet; recovery_profile.json",
        "rows": (report.get("holdout") or {}).get("planned"),
        "seconds": seconds,
    }
    # Insert in pipeline order before publication, not after.
    index = next((i for i, stage in enumerate(stages) if stage["stage"] in (
        "Экспорт метрик в CSV", "Запись метрик в ClickHouse"
    )), len(stages))
    stages.insert(index, row)
    print(f"{run_id[:8]}: {STAGE} +{seconds} с (лог {path.name}); сумма этапов {sum(s['seconds'] for s in stages):.1f} с")
    if not dry_run:
        cfg.atomic_json(report_path, report)
    return True


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "spark-service":
        serve_spark_jobs()
    elif len(sys.argv) == 4 and sys.argv[1] == "spark-stage":
        run_spark_stage(*sys.argv[2:])
    else:
        cli_main()
