# Validation record

## Previous release checks

- The bundled demo was generated with a real CatBoost classifier, positive-duration regressor and Platt calibrator trained on synthetic data. Source: `SYNTHETIC DEMO / pandas reference`; 17,280 daily rows, 13,056 training rows, 2,688 calibration rows, 1,344 test rows and 192 next-day pairs.
- Seven automated checks passed in the previous release; the test suite and its dependencies have since been removed as requested. Those results are historical, not a new test run.
- Python source parsing and React source syntax checks passed in the previous release.
- All three Jupyter notebooks passed nbformat validation in the previous release.

## Current release configuration

- Python application package moved from `radar/` to root `scripts/`; Python module commands now use `python -m scripts.cli`.
- PowerShell and shell launch helpers are in root `utils/`.
- Jupyter notebooks and mutable model/report artifacts are under `models/notebooks/` and `models/artifacts/`.
- Airflow DAG source is under `airflow/scripts/`; Compose sets `AIRFLOW__CORE__DAGS_FOLDER=/opt/airflow/scripts` and mounts that directory read-only.
- Spark Engine container limit: 28 GiB and 8 CPU cores (`local[8]`), with 24 GiB JVM driver heap.
- Jupyter container limit: 768 MiB and 0.5 CPU, with `local[1]` and 384 MiB JVM driver heap.
- Remaining limits: ClickHouse 1,536 MiB; Airflow 1,024 MiB; FastAPI 512 MiB; frontend 256 MiB. Total: 32,768 MiB (32 GiB).
- ClickHouse server memory ceiling set to 1,100,000,000 bytes under its 1,536 MiB container limit. Healthcheck uses explicit loopback/native endpoint, configured ClickHouse credentials, 60-second start period, and longer timeout/retry budget.
- Existing private Parser host ports remain 18470–18475 on `10.11.10.204`.

## Dependency alignment

- Shared dependency versions for FastAPI, Uvicorn, Pydantic, ClickHouse Connect, NumPy, SciPy, scikit-learn, joblib, pandas, matplotlib, JupyterLab, ipykernel, nbformat and ipywidgets are aligned with the supplied Franklins Knowledge Hub requirements file.
- Project-specific PySpark, PyArrow, CatBoost, Hugging Face Hub and Requests dependencies remain included.

## Static verification scope

The release was checked for Python syntax, notebook JSON validity, Compose YAML structure, memory-budget arithmetic, module/path references and ZIP integrity. This does not prove a successful Docker build or a real Spark execution on the Parser host.

## Not executed in preparation environment

Docker Engine/daemon, Spark/PySpark, PyArrow and ClickHouse were unavailable; network access to npm, PyPI and Hugging Face was not available. Therefore no full FreshRetailNet download, 116.4-million-row Spark run, ClickHouse ingestion, Airflow end-to-end execution, browser rendering or actual resource-peak measurement was performed here. The included model/report artifacts are synthetic demo outputs, not real FreshRetailNet results.

## Local verification order on Parser

1. Check that private IP `10.11.10.204` is assigned and TCP ports 18470–18475 remain free.
2. Run `docker compose config --quiet`, then `docker compose up -d --build`.
3. Check `docker compose ps` and `docker stats --no-stream`; verify all six containers stay within the configured aggregate limits.
4. Open dashboard, FastAPI docs, Airflow, JupyterLab and ClickHouse Play. Spark UI at port 18474 is available only while a Spark job is active.
5. Run `docker compose exec -T engine python -m scripts.cli pipeline --mode demo` to validate the Spark + ClickHouse path on generated data.
6. Run `docker compose exec -T engine python -m scripts.cli pipeline --mode real --download` for the official dataset; monitor memory, disk, Spark UI and ClickHouse row counts.
7. Trigger the `fresh_stockout_daily` DAG after a successful manual run; DAG source is in `airflow/scripts/`.

Do not present synthetic demo metrics as measured performance on FreshRetailNet or as production outcomes in a CV.
