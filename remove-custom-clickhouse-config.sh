#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
CUSTOM_CONFIG="${PROJECT_ROOT}/db/memory.xml"

if [[ -f "${CUSTOM_CONFIG}" ]]; then
  rm -- "${CUSTOM_CONFIG}"
  echo "Removed custom ClickHouse config: db/memory.xml"
else
  echo "Custom ClickHouse config already absent: db/memory.xml"
fi

echo "ClickHouse will now use the stock configuration from clickhouse/clickhouse-server:24.8."
