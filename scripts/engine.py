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
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from . import storage
from .storage import atomic_json, read_json

cfg = storage

log = logging.getLogger("radar")


# ── Команды конвейера ───────────────────────────────────────────────
def prepare(mode: str = "real", publish: bool = True) -> dict:
    """Spark: проверка, факты, признаки. Затем загрузка фактов в ClickHouse."""
    from spark.pipeline import prepare as run

    with storage.pipeline_lock():
        meta = run(mode)
        if publish:
            for table, rows in (("hourly", meta["hourly_rows"]),
                                ("daily", meta["quality"]["rows_valid"])):
                started = time.perf_counter()
                storage.publish_facts(table, rows)
                meta["stages"].append({
                    "stage": f"Загрузка {table} в ClickHouse", "kind": "storage",
                    "expression": f"EXCHANGE TABLES {table} AND {table}_stage",
                    "inputs": f"processed/{table}", "output": f"{storage.DATABASE}.{table}",
                    "rows": rows, "seconds": round(time.perf_counter() - started, 3)})
            storage.atomic_json(cfg.ART / "spark.json", meta)
    return meta


def train(asof: str | None = None, publish: bool = True, random_forest: bool | None = None) -> dict:
    from .model import run

    path = cfg.ART / "spark.json"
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


def submit(asof: str | None = None, timeout: int = 6 * 3600, *, random_forest: bool | None = None) -> str:
    """Отправляет обучение в engine: там память под модели, в notebook её нет."""
    import requests

    base = os.getenv("ENGINE_URL", "http://engine:8001")
    response = requests.post(f"{base}/jobs", json={"asof": asof, "random_forest": random_forest}, timeout=30)
    response.raise_for_status()
    job = response.json()["job_id"]
    log.info("Задача обучения %s", job)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        state = requests.get(f"{base}/jobs/{job}", timeout=30).json()
        if state["state"] == "success":
            return job
        if state["state"] == "failed":
            raise RuntimeError("Обучение не завершилось:\n" + "\n".join(state["log_tail"]))
        time.sleep(5)
    raise TimeoutError(f"Обучение {job} не завершилось за {timeout // 3600} ч")


def verify() -> dict:
    from spark.pipeline import verify as run
    result = run()
    log.info("Spark SQL и отчёт совпадают, расхождение %.1e", result["max_difference"])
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
    log.info("Рабочая модель %s, ROC-AUC %.4f, цена ошибок %.0f на 1000", best["name"],
             best["metrics"]["roc_auc"], best["metrics"]["cost_per_1000"])


def spark_stage(stage: str) -> dict:
    """Jupyter отправляет задачи в engine. В тестах можно использовать локальный Spark."""
    if os.getenv("SPARK_JOB_URL"):
        return run_spark_job(stage)
    return {"prepare": prepare, "verify": verify}[stage]()


def cli_main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("py4j").setLevel(logging.WARNING)
    parser = argparse.ArgumentParser(prog="scripts.engine", description=__doc__)
    parser.add_argument("command", choices=["init-db", "download", "prepare", "train", "submit",
                                            "verify", "all", "demo", "analytics", "recovery"])
    parser.add_argument("--asof", help="последняя дата теста ГГГГ-ММ-ДД; по умолчанию FORECAST_END для реальных данных")
    parser.add_argument("--random-forest", action=argparse.BooleanOptionalAction, default=None,
                        help="включить XGBRF (10 обучаемых моделей вместо 9)")
    args = parser.parse_args()

    if args.command == "init-db":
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
    elif args.command == "demo":
        summary(demo(args.random_forest))
    else:
        storage.download_dataset()
        spark_stage("prepare")
        submit(args.asof, random_forest=args.random_forest)
        spark_stage("verify")
        summary(storage.read_json(cfg.ART / "report.json"))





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
            command = [sys.executable, "-m", "scripts.engine", "train"]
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
        if state['status'] == 'succeeded':
            return state['result']
        if state['status'] == 'failed':
            print('Данные cgroup:', state['diagnostics'], flush=True)
            raise RuntimeError(state['error'])
        time.sleep(2)



# ── Внутренний Spark job service ───────────────────────────────────────────────
STAGES = {'prepare', 'verify'}
ACTIVE = {'queued', 'running'}


def read_cgroup():
    """Best-effort cgroup v2 diagnostics. An increased oom_kill confirms an OOM kill."""
    root = Path('/sys/fs/cgroup')
    data = {}
    for key in ('memory.max', 'memory.current', 'memory.peak'):
        try:
            data[key] = (root / key).read_text().strip()
        except OSError:
            pass
    try:
        data.update({k: int(v) for k, v in (line.split() for line in (root / 'memory.events').read_text().splitlines())})
    except (OSError, ValueError):
        pass
    # cgroup v1: failcnt counts allocation failures; it is not evidence of an OOM kill by itself.
    for key in ('memory.limit_in_bytes', 'memory.usage_in_bytes', 'memory.failcnt'):
        try:
            data[key] = (root / 'memory' / key).read_text().strip()
        except OSError:
            pass
    return data


def job_environment():
    env = os.environ.copy()
    master = env['RADAR_ETL_SPARK_MASTER']
    memory = env['RADAR_ETL_DRIVER_MEMORY']
    if not re.fullmatch(r'local(?:\[(?:[1-9]\d*|\*)\])?', master):
        raise ValueError(f'Expected local Spark master, received {master!r}')
    if not re.fullmatch(r'[1-9]\d*[kKmMgGtT]', memory):
        raise ValueError('Invalid Spark driver memory')
    env.update({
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
                                      text=True, encoding='utf-8', errors='replace', bufsize=1) as proc:
                    for line in proc.stdout:
                        self._log(job, line)
                    code = proc.wait()
                after = read_cgroup()
                killed = after.get('oom_kill', 0) > before.get('oom_kill', 0)
                with self.lock:
                    job['diagnostics'] = {'before': before, 'after': after, 'exit_code': code, 'oom_kill_increased': killed}
                    if code == 0 and result.is_file():
                        job['result'] = json.loads(result.read_text(encoding='utf-8'))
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

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "spark-service":
        serve_spark_jobs()
    elif len(sys.argv) == 4 and sys.argv[1] == "spark-stage":
        run_spark_stage(*sys.argv[2:])
    else:
        cli_main()
