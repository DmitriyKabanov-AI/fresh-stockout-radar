# Validation record

## Runtime topology

- `spark-master` is a persistent Apache Spark Standalone Master. Its web UI is published on `SERVER_BIND_IP:SPARK_HOST_PORT` (Parser: `10.11.10.204:18474`); internal RPC endpoint is `spark://spark-master:7077`.
- `engine` runs the Spark Worker (6 cores / 22 GiB advertised) and the internal Engine job API on port 8001. The API remains private to the Compose network.
- `notebook` is the Spark driver/client. It connects to the Master and launches ETL from `models/notebooks/01_data_quality_and_eda.ipynb`. Driver JVM heap is 512 MiB.
- Spark executors use 18 GiB heap. The Worker container limit is 27 GiB.
- The Master UI remains available when no Spark application is running. It shows registered workers and active/completed applications. Application UI 4040 is driver-local and is not the published 18474 endpoint.

## Jupyter workflow

1. `00_download_dataset.ipynb` downloads the official FreshRetailNet-50K revision `c374e85` to `data/raw` and validates parquet metadata. It does not start Spark.
2. `01_data_quality_and_eda.ipynb` checks that the Master has an `ALIVE` Worker, acquires the shared pipeline lock, runs `spark.prepare.run("real")` from the notebook kernel, publishes hourly facts to ClickHouse, releases the lock, and submits CatBoost training to the Engine job API. ML training therefore runs in the 27 GiB Engine container rather than the 1 GiB Jupyter container.
3. `02_ml_evaluation_and_decisions.ipynb` and `03_operations_and_lost_demand.ipynb` inspect the published real report.
4. `04_cleanup_dataset_and_spark.ipynb` stops Spark contexts in the current kernel, waits until the Master reports no active applications, then removes raw/processed parquet and Spark temporary/event-log files. It leaves Master/Worker daemons running, so the Master UI remains available.

The CLI `pipeline` command is train/score-only. It consumes features already produced by Notebook 01 and does not launch Spark. Airflow uses this train-only path; it does not download data or run Spark ETL.

## ClickHouse bootstrap

`db-init` runs after the ClickHouse native healthcheck succeeds and before API, Engine and Jupyter are marked ready. The healthcheck explicitly selects the always-present `default` database so a missing `radar` database cannot block the bootstrap job. `scripts.init_db` connects to the always-present `default` database, executes `CREATE DATABASE IF NOT EXISTS radar`, applies the idempotent DDL in `db/init/01-schema.sql`, and verifies `hourly`, `hourly_stage`, `predictions`, and `daily_stockouts`.

This explicitly handles existing Docker volumes: ClickHouse's `/docker-entrypoint-initdb.d` scripts and `CLICKHOUSE_DB` environment variable are first-initialization mechanisms and are not replayed when `/var/lib/clickhouse` already contains data. The custom `db/memory.xml` bind mount is not used; the stock ClickHouse server configuration avoids the earlier background-pool startup failure.

Do not remove the `ch-data` volume and do not run `docker compose down -v` to resolve a missing database.

## Frontend behavior

- Frontend accepts only complete schema-version 1 reports with `source=real` and `spark.source=real`.
- Synthetic demo artifacts remain in the project for local debugging but are not rendered as FreshRetailNet results.
- If a real report is not yet available, the dashboard shows only a compact inline status strip; it does not show a large start/welcome panel.

## Resource limits

- Engine Worker: 27 GiB container; 22 GiB advertised Worker memory; 6 cores.
- Spark Master: 512 MiB.
- Jupyter: 1 GiB container; 512 MiB driver heap.
- ClickHouse: 1,280 MiB.
- Airflow: 1,024 MiB.
- FastAPI: 512 MiB.
- Frontend: 256 MiB.
- Persistent service limits total 31.5 GiB. One-shot `db-init` is capped at 256 MiB during startup.

These are configured limits, not a measured peak. Leave additional host memory for the OS, Docker and other projects.

## Static verification scope

The patch is checked for Python syntax, shell syntax, JSX transpilation, notebook JSON/code-cell syntax, Compose YAML parsing, required paths, and ZIP integrity.

## Not executed in preparation environment

No connection to Parser, Docker daemon, Spark Master, Spark Worker, ClickHouse or the live Jupyter service was available from the preparation environment. Therefore the real 4.85-million-row FreshRetailNet ETL, ClickHouse publication, Spark Worker registration and browser rendering must be confirmed on Parser after applying the patch.

## Parser verification

```bash
docker compose config --quiet
docker compose up -d --build --force-recreate clickhouse db-init spark-master engine notebook api frontend airflow
docker compose ps
docker compose logs --tail=100 db-init spark-master engine
```

Open the Spark Master UI at `http://10.11.10.204:18474`. It should show one Worker in state `ALIVE`, with 6 cores and approximately 22 GiB available memory.

Then run Notebook 00 followed by Notebook 01 from JupyterLab. No Spark command is required in the console.
