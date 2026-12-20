"""Notebook client: launch Spark in engine and stream the output back to Jupyter."""
import json
import os
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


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


def main():
    import argparse
    parser = argparse.ArgumentParser(description='Fresh Stockout Radar — Spark in engine')
    parser.add_argument('stage', choices=['prepare', 'verify', 'all'])
    args = parser.parse_args()
    if args.stage == 'all':
        from scripts import cli, storage
        storage.download_dataset()
        run_spark_job('prepare')
        cli.submit(None)
        run_spark_job('verify')
    else:
        run_spark_job(args.stage)


if __name__ == '__main__':
    main()
