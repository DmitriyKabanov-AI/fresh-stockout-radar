#!/usr/bin/env bash
set -euo pipefail

python -u -m scripts.spark_job_service &
job_pid=$!
bash /app/scripts/run_engine.sh &
engine_pid=$!

shutdown() {
    kill -TERM "$job_pid" "$engine_pid" 2>/dev/null || true
    wait "$job_pid" "$engine_pid" 2>/dev/null || true
}
trap 'shutdown; exit 143' TERM
trap 'shutdown; exit 130' INT

set +e
wait -n "$job_pid" "$engine_pid"
rc=$?
set -e
shutdown
exit "$rc"
