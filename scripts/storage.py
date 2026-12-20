"""Файлы, загрузка датасета, справочники и ClickHouse."""
from __future__ import annotations

import csv
import fcntl
import json
import logging
import os
import re
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from . import config as cfg

log = logging.getLogger("radar.storage")


# ── JSON и блокировка ───────────────────────────────────────────────────────
def atomic_json(path: Path, obj: object) -> None:
    """Пишет JSON через временный файл: читатель никогда не видит половину."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)

    def default(value):
        for method in ("item", "tolist", "isoformat"):
            if hasattr(value, method) and not (
                method == "item" and getattr(value, "size", 1) != 1
            ):
                return getattr(value, method)()
        raise TypeError(type(value).__name__)

    fd, name = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(obj, handle, default=default, ensure_ascii=False,
                      allow_nan=False, separators=(",", ":"))
        os.chmod(name, 0o644)
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def read_json(path: Path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


@contextmanager
def pipeline_lock():
    """Один расчёт на проект: ноутбук, CLI и engine делят один файл."""
    cfg.ART.mkdir(parents=True, exist_ok=True)
    with cfg.LOCK_FILE.open("a+") as handle:
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise RuntimeError(
                "Другой расчёт или очистка уже выполняется. Дождитесь завершения."
            ) from exc
        try:
            yield
        finally:
            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


# ── Датасет ─────────────────────────────────────────────────────────────────
def raw_files() -> dict[str, Path]:
    return {split: cfg.RAW / "data" / f"{split}.parquet" for split in ("train", "eval")}


def download_dataset() -> dict:
    """Скачивает FreshRetailNet-LT и сверяет число строк с карточкой."""
    import pyarrow.parquet as pq
    from huggingface_hub import snapshot_download

    started = time.perf_counter()
    cfg.RAW.mkdir(parents=True, exist_ok=True)
    log.info("Загрузка %s @ %s", cfg.DATASET_REPO, cfg.DATASET_REVISION[:8])
    snapshot_download(
        repo_id=cfg.DATASET_REPO, repo_type="dataset",
        revision=cfg.DATASET_REVISION,
        allow_patterns=["data/*.parquet", "README.md"],
        local_dir=cfg.RAW,
    )
    files, rows = {}, {}
    for split, path in raw_files().items():
        if not path.is_file():
            raise FileNotFoundError(f"В ревизии нет файла {path.name}")
        rows[split] = pq.ParquetFile(path).metadata.num_rows
        files[split] = {"path": str(path.relative_to(cfg.RAW)),
                        "bytes": path.stat().st_size, "rows": rows[split]}
    if rows != cfg.EXPECTED_ROWS:
        raise ValueError(f"Строк {rows}, ожидалось {cfg.EXPECTED_ROWS}. "
                         "В data/raw лежит другая версия датасета.")
    manifest = {"repo_id": cfg.DATASET_REPO, "revision": cfg.DATASET_REVISION,
                "seconds": round(time.perf_counter() - started, 1), "files": files,
                "rows": sum(rows.values())}
    atomic_json(cfg.ART / "download.json", manifest)
    return manifest


def check_manifest() -> dict:
    """Не даёт посчитать старые файлы 50K как LT: имена у них одинаковые."""
    path = cfg.ART / "download.json"
    manifest = read_json(path) if path.is_file() else {}
    if manifest.get("repo_id") != cfg.DATASET_REPO:
        raise RuntimeError("В data/raw нет проверенного FreshRetailNet-LT. "
                           "Выполните ноутбук 00_download_dataset.ipynb.")
    for split, path in raw_files().items():
        expected = manifest["files"][split]["bytes"]
        if not path.is_file() or path.stat().st_size != expected:
            raise RuntimeError(f"{path.name} изменился после загрузки. Повторите ноутбук 00.")
    return manifest


# ── Справочники названий ────────────────────────────────────────────────────
def read_reference_labels() -> dict:
    """Названия для обезличенных ID из data/reference. Без файла интерфейс
    показывает номер: выдуманных названий в проекте нет."""
    result: dict = {"cities": {}, "categories": {}, "warnings": []}
    for key in ("cities", "categories"):
        path = cfg.REFERENCE / f"{key}.csv"
        if not path.is_file():
            continue
        try:
            with path.open(encoding="utf-8-sig", newline="") as handle:
                reader = csv.DictReader(handle)
                if not {"id", "name_ru", "source"}.issubset(reader.fieldnames or []):
                    raise ValueError("ожидаются столбцы id,name_ru,source")
                for line, row in enumerate(reader, 2):
                    raw, name, source = ((row.get(k) or "").strip()
                                         for k in ("id", "name_ru", "source"))
                    if not (raw or name or source):
                        continue
                    if not (raw.isascii() and raw.isdecimal() and name and source):
                        raise ValueError(f"строка {line}: нужны ID, название и источник")
                    result[key][str(int(raw))] = name
        except (OSError, UnicodeError, csv.Error, ValueError) as exc:
            result[key] = {}
            result["warnings"].append(f"{path.name}: {exc}")
    return result


# ── ClickHouse ──────────────────────────────────────────────────────────────
DATABASE = os.getenv("CH_DATABASE", "radar_lt")
if not re.fullmatch(r"[a-z_][a-z0-9_]*", DATABASE):
    raise ValueError("Недопустимое имя CH_DATABASE")

PREDICTION_COLS = [
    "run_id", "target_date", "city_id", "store_id", "product_id",
    "first_category_id", "probability", "alert", "onset_slot", "onset_dist",
    "expected_hours", "lost_demand", "demand_forecast", "profile",
    "sales_today", "oos_today", "oos_rate28", "history_days",
    "factors", "factor_values",
]
_schema_ready = False


def _connect(database: str):
    import clickhouse_connect

    password = os.getenv("CH_PASSWORD")
    if not password:
        raise RuntimeError("Не задан CH_PASSWORD")
    return clickhouse_connect.get_client(
        host=os.getenv("CH_HOST", "clickhouse"), port=int(os.getenv("CH_PORT", "8123")),
        username=os.getenv("CH_USER", "radar"), password=password, database=database,
        connect_timeout=15, send_receive_timeout=600,
    )


def schema_statements() -> list[str]:
    sql = (cfg.ROOT / "db" / "init" / "01-schema.sql").read_text(encoding="utf-8")
    sql = re.sub(r"--[^\n]*", "", sql).replace("radar_lt", DATABASE)
    return [part.strip() for part in sql.split(";") if part.strip()]


def ensure_schema() -> list[str]:
    """Создаёт базу и таблицы. На существующем томе init-скрипты Docker не
    запускаются, поэтому схема применяется и отсюда."""
    c = _connect("default")
    try:
        for statement in schema_statements():
            c.command(statement)
        rows = c.query("SELECT name FROM system.tables WHERE database={d:String} ORDER BY name",
                       parameters={"d": DATABASE}).result_rows
    finally:
        c.close()
    present = [r[0] for r in rows]
    missing = {"hourly", "hourly_stage", "daily", "daily_stage", "predictions"} - set(present)
    if missing:
        raise RuntimeError(f"В схеме ClickHouse нет таблиц: {sorted(missing)}")
    return present


@contextmanager
def clickhouse():
    global _schema_ready
    if not _schema_ready:
        ensure_schema()
        _schema_ready = True
    c = _connect(DATABASE)
    try:
        yield c
    finally:
        c.close()


def publish_facts(table: str, expected: int) -> int:
    """Загружает Parquet Spark в *_stage и атомарно меняет таблицы местами."""
    import pyarrow as pa
    import pyarrow.dataset as ds

    if table not in ("hourly", "daily"):
        raise ValueError(table)
    partitioning = ds.partitioning(
        pa.schema([("month", pa.int32()), ("city_id", pa.int32())]), flavor="hive")
    source = ds.dataset(cfg.PROCESSED / table, format="parquet", partitioning=partitioning)
    with clickhouse() as c:
        columns = [r[0] for r in c.query(f"DESCRIBE TABLE {table}").result_rows]
        c.command(f"TRUNCATE TABLE {table}_stage")
        total, pending, size = 0, [], 0

        def flush():
            nonlocal total, pending, size
            if pending:
                tab = pa.Table.from_batches(pending).combine_chunks()
                c.insert_arrow(f"{table}_stage", tab)
                total, pending, size = total + len(tab), [], 0

        # По одному разделу: в каждой вставке не больше одного месяца, иначе
        # ClickHouse получает слишком много мелких кусков.
        for fragment in sorted(source.get_fragments(), key=lambda f: f.path):
            for batch in fragment.to_batches(schema=source.schema, columns=columns,
                                             batch_size=262_144):
                if pending and size + len(batch) > 1_000_000:
                    flush()
                pending.append(batch)
                size += len(batch)
            flush()
        stored = c.query(f"SELECT count() FROM {table}_stage").result_rows[0][0]
        if not total or stored != total or total != expected:
            raise RuntimeError(f"{table}: Spark {expected}, отправлено {total}, "
                               f"в ClickHouse {stored}. Рабочая таблица не изменена.")
        c.command(f"EXCHANGE TABLES {table} AND {table}_stage")
        c.command(f"TRUNCATE TABLE {table}_stage")
    return total


def publish_predictions(run_id: str, rows: list[dict]) -> None:
    from datetime import date

    with clickhouse() as c:
        for start in range(0, len(rows), 10_000):
            block = [[run_id, date.fromisoformat(r["target_date"]),
                      *(r[k] for k in PREDICTION_COLS[2:])] for r in rows[start:start + 10_000]]
            c.insert("predictions", block, column_names=PREDICTION_COLS)
        stored = c.query("SELECT count() FROM predictions WHERE run_id={r:String}",
                         parameters={"r": run_id}).result_rows[0][0]
    if stored != len(rows):
        raise RuntimeError(f"Прогнозы: отправлено {len(rows)}, сохранено {stored}")
