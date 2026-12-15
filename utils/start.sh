#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
[ -f .env ] || { echo 'Missing .env; configure it from .env.example with real credentials.' >&2; exit 1; }
docker compose config --quiet
if [ "${1:-}" = "--without-notebook" ]; then
  docker compose up -d --build clickhouse engine api frontend airflow
else
  docker compose up -d --build
fi
show() { addr=$(docker compose port "$2" "$3" 2>/dev/null) || return 0; [ -z "$addr" ] || printf '%s: http://%s%s\n' "$1" "$addr" "$4"; }
show Dashboard frontend 80 ''
show FastAPI api 8000 /docs
show Airflow airflow 8080 ''
show ClickHouse clickhouse 8123 /play
show JupyterLab notebook 8888 /lab
show 'Spark UI (active job only)' engine 4040 ''
