"""Internal Spark job service. A single isolated JVM runs in engine, not Jupyter."""
import collections
import hmac
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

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
                cmd = [sys.executable, '-u', '-m', 'scripts.spark_job_runner', job['stage'], str(result)]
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


def main():
    token = os.environ['SPARK_JOB_TOKEN']
    if not token:
        raise SystemExit('SPARK_JOB_TOKEN is required')
    job_environment()  # fail fast on invalid configuration
    server = ThreadingHTTPServer(('0.0.0.0', 8002), create_handler(Jobs(), token))
    print('Internal Spark job service ready on port 8002', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
