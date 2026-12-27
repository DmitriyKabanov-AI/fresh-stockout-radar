"""Конфигурация, данные и ClickHouse, хранение артефактов, сводки прогнозов и миграция."""
from __future__ import annotations

import os
from pathlib import Path
import csv
import json
import logging
import re
import tempfile
import time
from contextlib import contextmanager
import sys
from datetime import date, timedelta
import shutil


# ── Пути ────────────────────────────────────────────────────────────────────
ROOT = Path(os.getenv("PROJECT_ROOT", Path(__file__).resolve().parents[1]))
DATA = ROOT / "data"
RAW = DATA / "raw"
PROCESSED = DATA / "processed"
REFERENCE = DATA / "reference"
MODELS = ROOT / "models"
ART = MODELS / "artifacts"
SPARK_STATE = ROOT / "spark-state"
LOCK_FILE = ART / ".pipeline.lock"

# ── Датасет ─────────────────────────────────────────────────────────────────
DATASET_REPO = "Dingdong-Inc/FreshRetailNet-LT"
DATASET_REVISION = os.getenv(
    "DATASET_REVISION", "8a9543bee53de0e2edc90881c2bbd2bfb711cc51"
)
DATASET_URL = f"https://huggingface.co/datasets/{DATASET_REPO}"
# Объём из карточки датасета. Расхождение останавливает расчёт.
EXPECTED_ROWS = {"train": 7_869_549, "eval": 70_000}
MAX_INVALID_SHARE = float(os.getenv("MAX_INVALID_SHARE", "0.01"))

# ── Отчёт ───────────────────────────────────────────────────────────────────
# Версия 1 — отчёты по FreshRetailNet-50K; новый интерфейс их не читает.
SCHEMA_VERSION = 3
FEATURE_WINDOW_VERSION = 3

# ── Сутки и цикл пополнения ─────────────────────────────────────────────────
OPEN_HOUR, CLOSE_HOUR = 6, 22          # исторический контрольный интервал датасета [6, 22)
REPLENISH_HOUR = 0                     # граница аналитического цикла, не факт поставки
OPEN_HOURS = list(range(OPEN_HOUR, CLOSE_HOUR))
CYCLE_HOURS = list(range(24))  # 00…23
# cycle: полный 24-часовой расчётный цикл 00:00–23:59.
# open:  прежний контрольный интервал 06:00–21:59.
TARGET_WINDOW = os.getenv("TARGET_WINDOW", "cycle").strip().lower()
if TARGET_WINDOW not in ("cycle", "open"):
    raise ValueError("TARGET_WINDOW должен быть cycle или open")
ONSET_SLOTS = 24 if TARGET_WINDOW == "cycle" else len(OPEN_HOURS)
FORECAST_END = os.getenv("FORECAST_END", "2025-06-20").strip()  # последняя прогнозируемая календарная дата

def forecast_hours() -> list[int]:
    return CYCLE_HOURS if TARGET_WINDOW == "cycle" else OPEN_HOURS

# ── Обучение ────────────────────────────────────────────────────────────────
SEED = 42
INCLUDE_RANDOM_FOREST = os.getenv("INCLUDE_RANDOM_FOREST", "1").lower() in {"1", "true", "yes"}
COST_FP = float(os.getenv("COST_FP", "1"))
COST_FN = float(os.getenv("COST_FN", "5"))
TRAIN_CAP = int(os.getenv("TRAIN_CAP", "1000000"))
EVAL_CAP = int(os.getenv("EVAL_CAP", "400000"))
THREADS = int(os.getenv("ML_THREADS", "6"))
ITERATIONS = int(os.getenv("ML_ITERATIONS", "350"))
PREDICT_BATCH = max(1, int(os.getenv("ML_PREDICT_BATCH", "100000")))
HOLDOUT_DAYS = 30
BACKTEST_FOLDS = int(os.getenv("BACKTEST_FOLDS", "3"))

IDS = [
    "city_id", "store_id", "product_id", "first_category_id",
    "second_category_id", "third_category_id", "management_group_id",
]
KEYS = ["store_id", "product_id"]
NUMERIC = [
    # календарь дня прогноза — известен заранее
    "next_dow", "next_weekend", "next_month", "next_doy_sin", "next_doy_cos",
    # состояние на конец текущего дня
    "sales_today", "oos_today", "onset_today", "oos_close_today",
    "discount_today", "activity_today", "holiday_today",
    "temp_today", "rain_today", "humidity_today", "wind_today",
    # история ряда
    "sales_lag7", "oos_lag7", "sales_lag14", "oos_lag14",
    "sales_mean7", "sales_mean14", "sales_mean28", "sales_std28",
    "oos_mean7", "oos_mean14", "oos_mean28", "oos_rate14", "oos_rate28",
    "onset_mean28", "available_rate7", "available_rate28", "profile_mean", "profile_peak",
    "history_days",
    # соседи: магазин, товар и город за тот же день
    "store_oos_today", "product_oos_today", "city_oos_today",
]
FEATURES = IDS + NUMERIC

FEATURE_NAMES = {
    "city_id": "Город", "store_id": "Магазин", "product_id": "Товар",
    "first_category_id": "Категория, уровень 1",
    "second_category_id": "Категория, уровень 2",
    "third_category_id": "Категория, уровень 3",
    "management_group_id": "Группа управления",
    "next_dow": "День недели прогноза", "next_weekend": "Выходной в день прогноза",
    "next_month": "Месяц прогноза", "next_doy_sin": "Сезонность (sin)",
    "next_doy_cos": "Сезонность (cos)",
    "sales_today": "Продажи за день", "oos_today": "Часы дефицита за день",
    "onset_today": "Час начала дефицита сегодня",
    "oos_close_today": "Дефицит в последний час наблюдения",
    "discount_today": "Уровень цены (1 = без скидки)",
    "activity_today": "Акция", "holiday_today": "Праздник",
    "temp_today": "Температура", "rain_today": "Осадки",
    "humidity_today": "Влажность", "wind_today": "Ветер",
    "sales_lag7": "Продажи неделю назад", "oos_lag7": "Дефицит неделю назад",
    "sales_lag14": "Продажи две недели назад",
    "oos_lag14": "Дефицит две недели назад",
    "sales_mean7": "Средние продажи, 7 дней",
    "sales_mean14": "Средние продажи, 14 дней",
    "sales_mean28": "Средние продажи, 28 дней",
    "sales_std28": "Разброс продаж, 28 дней",
    "oos_mean7": "Средние часы дефицита, 7 дней",
    "oos_mean14": "Средние часы дефицита, 14 дней",
    "oos_mean28": "Средние часы дефицита, 28 дней",
    "oos_rate14": "Доля дней с дефицитом, 14 дней",
    "oos_rate28": "Доля дней с дефицитом, 28 дней",
    "onset_mean28": "Обычный час начала дефицита, 28 дней",
    "available_rate7": "Продажи в час наличия, 7 дней",
    "available_rate28": "Продажи в час наличия, 28 дней",
    "profile_mean": "Средний спрос по часам", "profile_peak": "Пиковый спрос по часам",
    "history_days": "Дней истории (из 28)",
    "store_oos_today": "Дефицит по магазину", "product_oos_today": "Дефицит по товару",
    "city_oos_today": "Дефицит по городу",
}


def cycle_label(slot: int) -> str:
    """Слот цикла 0…23 → час на часах: 0 = 00:00, 23 = 23:00."""
    start_hour = 0 if TARGET_WINDOW == "cycle" else OPEN_HOUR
    return f"{(start_hour + int(slot)) % 24:02d}:00"


cfg = sys.modules[__name__]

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
    import fcntl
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
    missing = {"hourly", "hourly_stage", "daily", "daily_stage", "predictions", "ml_model_metrics"} - set(present)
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
        last_log = time.monotonic()

        def flush():
            nonlocal total, pending, size, last_log
            if pending:
                tab = pa.Table.from_batches(pending).combine_chunks()
                c.insert_arrow(f"{table}_stage", tab)
                total, pending, size = total + len(tab), [], 0
                now = time.monotonic()
                if now-last_log >= 30 or total == expected:
                    log.info("ClickHouse %s: %s/%s (%.1f%%)", table, f"{total:,}", f"{expected:,}", 100*total/max(1, expected))
                    last_log = now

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




def publish_model_metrics(report: dict) -> int:
    """Publish the complete model comparison without modifying operational tables."""
    from .ml_metrics import clickhouse_rows

    columns = [
        "run_id", "dataset", "revision", "source", "origin", "test_end", "target_window",
        "model_key", "model_name", "kind", "is_champion", "evaluation_split", "metric",
        "value", "threshold", "cost_fp", "cost_fn",
    ]
    rows = clickhouse_rows(report)
    with clickhouse() as c:
        # A run_id is unique. If already published, fail rather than duplicating history.
        existing = c.query("SELECT count() FROM ml_model_metrics WHERE run_id={r:String}",
                           parameters={"r": report["run_id"]}).result_rows[0][0]
        if existing:
            raise RuntimeError(f"Метрики расчёта {report['run_id']} уже опубликованы")
        c.insert("ml_model_metrics", rows, column_names=columns)
        count, unique = c.query(
            "SELECT count(), uniqExact(tuple(model_key, evaluation_split, metric)) "
            "FROM ml_model_metrics WHERE run_id={r:String}",
            parameters={"r": report["run_id"]}).result_rows[0]
    if count != len(rows) or unique != len(rows):
        raise RuntimeError(f"Метрики: отправлено {len(rows)}, сохранено {count}, уникальных {unique}")
    return count


# ── Сохранённые прогнозы и проверка ───────────────────────────────────────────────
def month_path(report: dict):
    path = cfg.ART / report["run_id"] / "month_forecasts.parquet"
    if not path.is_file():
        raise FileNotFoundError("Нет прогнозов закрытого месяца. Запустите расчёт версии 3.")
    return path


def forecast(report: dict, rows: list[dict], days: int, threshold: float, group_by: str) -> dict:
    import polars as pl

    first = date.fromisoformat(report["target_date"])
    group_field = {"category": "first_category_id", "product": "product_id", "store": "store_id"}[group_by]
    if not 1 <= days <= 30:
        raise ValueError("Горизонт от 1 до 30 дней")
    frame = pl.scan_parquet(month_path(report)).filter(
        (pl.col("model") == report["champion"]) & (pl.col("horizon") <= days))
    # Фильтры API относятся к срезу пар, зафиксированному до теста.
    ids = sorted({(int(r["store_id"]), int(r["product_id"])) for r in rows})
    scope = pl.DataFrame(ids, schema={"store_id": pl.Int32, "product_id": pl.Int32}, orient="row").lazy()
    frame = frame.with_columns(pl.col("store_id", "product_id").cast(pl.Int32)).join(
        scope, on=["store_id", "product_id"], how="semi")
    # Порог только для визуального what-if: вероятности и champion не меняются.
    pred = pl.col("p") >= threshold
    y = pl.col("y")
    aggregations = [
        pl.len().alias("pairs"), pl.col("p").sum().alias("expected"),
        pred.sum().alias("alerts"), y.is_not_null().sum().alias("evaluated"),
        y.sum().alias("actual"), pl.col("p").filter(y.is_not_null()).sum().alias("matched_expected"),
        ((y == 1) & pred).sum().alias("tp"), ((y == 0) & pred).sum().alias("fp"),
        ((y == 1) & ~pred).sum().alias("fn"), ((y == 0) & ~pred).sum().alias("tn"),
    ]

    def nullable(row):
        row["correct"] = row["tp"] + row["tn"]
        if not row["evaluated"]:
            row["actual"] = row["matched_expected"] = None
        return row

    daily_rows = frame.group_by("horizon").agg(*aggregations).collect().to_dicts()
    by_day = {r["horizon"]: nullable(r) for r in daily_rows}
    daily = []
    for h in range(1, days + 1):
        row = by_day.get(h, {"pairs": 0, "expected": 0.0, "alerts": 0, "evaluated": 0,
                            "actual": None, "matched_expected": None,
                            "tp": 0, "fp": 0, "fn": 0, "tn": 0, "correct": 0})
        daily.append({**row, "date": str(first + timedelta(days=h - 1)), "horizon": h})
    totals = frame.group_by(group_field).agg(pl.col("p").sum().alias("expected_pair_days"))
    last = frame.filter(pl.col("horizon") == days).group_by(group_field).agg(*aggregations)
    groups = last.join(totals, on=group_field).collect().to_dicts()
    for r in groups:
        nullable(r)
        r["id"] = r.pop(group_field)
        r["total"] = r["pairs"]
        r["mean_risk"] = r["expected"] / r["pairs"] if r["pairs"] else None
    groups.sort(key=lambda r: (-r["expected"], r["id"]))
    final = daily[-1]
    return {
        "run_id": report["run_id"], "asof": report["asof"], "days": days,
        "threshold": threshold, "group_by": group_by, "target_date": final["date"],
        "method": "direct_ml", "lookback": 0, "min_history": 0,
        "summary": {**{k: final[k] for k in ("pairs", "expected", "alerts", "evaluated", "actual",
                                             "matched_expected", "correct", "tp", "fp", "fn", "tn")},
                    "total": len(rows), "expected_pair_days": sum(d["expected"] for d in daily)},
        "daily": daily, "groups": groups,
    }


# ── Миграция предыдущей версии ───────────────────────────────────────────────
LEGACY_RUN = "c52a8451de5940888731648752d1d95d"


def migrate_run(root: Path) -> Path | None:
    """Перенос только запрошенного каталога. Никаких слияний или перезаписи."""
    models = root / "models"
    source = models / LEGACY_RUN
    target = models / "artifacts" / LEGACY_RUN
    if not source.exists() and not source.is_symlink():
        return None
    if (not source.is_dir() or source.is_symlink() or target.parent.is_symlink()
            or models.resolve() != source.resolve().parent
            or target.parent.resolve().parent != models.resolve()):
        raise ValueError(f"Проверьте пути {source} и {target.parent}")
    if target.exists() or target.is_symlink():
        raise FileExistsError(f"Обнаружены две версии {LEGACY_RUN}. Сверьте {source} и {target}.")
    target.parent.mkdir(exist_ok=True)
    source.rename(target)
    return target


def archive_old_code(root: Path) -> Path | None:
    """Сохранить старые исходники за пределами проекта. Локальные данные остаются на месте."""
    candidates = [root / "utils"]
    candidates.extend(root / name for name in (
        "scripts/cli.py", "scripts/config.py", "scripts/metrics.py", "scripts/scenario.py",
        "scripts/synthetic.py", "scripts/upgrade.py", "scripts/worker.py",
        "scripts/spark_job_client.py", "scripts/spark_job_runner.py", "scripts/spark_job_service.py",
        "spark/prepare.py", "spark/metrics.py", "spark/session.py"))
    for folder in (root, root / "scripts", root / "frontend"):
        if folder.is_dir() and not folder.is_symlink():
            candidates.extend(p for p in folder.iterdir()
                              if p.suffix.lower() in {".ps1", ".psm1", ".psd1"})
    candidates.extend(root / "frontend" / name for name in OLD_FRONTEND)
    candidates.extend(root / name for name in ("repair_frontend_legacy.py", "scripts/repair_frontend_legacy.py"))
    paths = [p for p in candidates if p.exists() or p.is_symlink()]
    if not paths:
        return None
    if any(p.parent.resolve() != p.parent for p in paths):
        raise ValueError("В старых каталогах обнаружены ссылки. Перенос кода отменён.")
    backup = Path(tempfile.mkdtemp(prefix=root.name + "-previous-", dir=root.parent))
    print("Копия старого кода:", backup)
    for path in paths:
        target = backup / path.relative_to(root)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(path), str(target))
    return backup


def migrate_project():
    root = Path(__file__).resolve().parents[1]
    if not all((root / p).is_file() for p in ("compose.yaml", "frontend/src/app/main.tsx",
                                               "frontend/src/components/ui.tsx", "tests/test_pipeline.py")):
        raise SystemExit("Сначала распакуйте обновление целиком в корень проекта.")
    moved = migrate_run(root)
    if moved:
        print("Перенесено:", moved)
    elif (root / "models" / "artifacts" / LEGACY_RUN).is_dir():
        print("Каталог расчёта уже на месте.")
    else:
        print("Старого каталога расчёта здесь нет. Веса не переносились.")
    if archive_old_code(root) is None:
        print("Устаревших файлов не найдено.")


# Только файлы прежнего фронтенда из списка исключений версии 2.0.
OLD_FRONTEND = (
    ".env.example",
    "App.jsx.diff",
    "MIDDLE_DASHBOARD.md",
    "docker-compose.snippet.yml",
    "docker-compose.yml",
    "docs/README.md",
    "eslint.config.js",
    "nginx.conf",
    "postcss.config.js",
    "src/App.jsx",
    "src/api/adapters.ts",
    "src/api/queries.ts",
    "src/api/schemas.ts",
    "src/app/providers.tsx",
    "src/app/router.tsx",
    "src/app/theme.tsx",
    "src/components/AnimatedNumber.tsx",
    "src/components/Banners.tsx",
    "src/components/ChartCard.tsx",
    "src/components/DataTable.tsx",
    "src/components/EChart.tsx",
    "src/components/FilterBar.tsx",
    "src/components/KpiCard.tsx",
    "src/components/Monitoring.jsx",
    "src/components/PageHeader.tsx",
    "src/components/Pagination.tsx",
    "src/components/ProbabilityBar.tsx",
    "src/components/RiskBadge.tsx",
    "src/components/Segmented.tsx",
    "src/components/Skeleton.tsx",
    "src/components/States.tsx",
    "src/components/icons.jsx",
    "src/components/labels.js",
    "src/components/middle/ActionTable.jsx",
    "src/components/middle/AnalystPanel.jsx",
    "src/components/middle/CostPanel.jsx",
    "src/components/middle/MiddleDashboard.jsx",
    "src/components/middle/OverviewKpis.jsx",
    "src/components/middle/TrendCharts.jsx",
    "src/components/middle/shared.jsx",
    "src/components/ui.jsx",
    "src/features/monitoring/RunStatusCard.tsx",
    "src/features/monitoring/charts.tsx",
    "src/features/products/HistoryChart.tsx",
    "src/features/products/ProfileChart.tsx",
    "src/features/products/ShapBars.tsx",
    "src/features/risks/CityRiskList.tsx",
    "src/features/risks/riskColumns.tsx",
    "src/features/risks/useRiskFilters.ts",
    "src/features/stores/StoreDemandHeatmap.tsx",
    "src/lib/cn.ts",
    "src/lib/echartsTheme.ts",
    "src/lib/env.ts",
    "src/lib/motion.ts",
    "src/lib/risk.ts",
    "src/lib/useDebounced.ts",
    "src/main.jsx",
    "src/main.tsx",
    "src/mocks/browser.ts",
    "src/mocks/fixtures/data.ts",
    "src/mocks/fixtures/random.ts",
    "src/mocks/server.ts",
    "src/pages/AboutPage.tsx",
    "src/pages/MonitoringPage.tsx",
    "src/pages/NotFoundPage.tsx",
    "src/pages/OverviewPage.tsx",
    "src/pages/ProductDetailPage.tsx",
    "src/pages/RiskListPage.tsx",
    "src/pages/StoreDetailPage.tsx",
    "src/pages/StoresPage.tsx",
    "src/style.css",
    "src/styles/tokens.css",
    "tailwind.config.js",
    "tests/errors.test.tsx",
    "tests/filters.test.tsx",
    "tests/motion.test.tsx",
    "tests/pages.test.tsx",
    "tests/utils.tsx",
    "vite.config.js",
)

if __name__ == "__main__":
    migrate_project()


# ── Историческое восстановление наличия ─────────────────────────────────────
RECOVERY_LOOKBACK = 28


def _recovery_episodes(rows, start, origin):
    """Завершённые эпизоды 0→1…1→0, в том числе через полночь.
    Пропуски и неизвестное начало цензурируют эпизод.
    """
    from collections import defaultdict
    totals = defaultdict(lambda: [0, 0])
    previous_key = previous_day = None
    status_before = onset = None
    for dt, store, product, category, statuses in rows.sort(
            ["store_id", "product_id", "dt"]).select(
            "dt", "store_id", "product_id", "first_category_id", "observed_status").iter_rows():
        key = (store, product)
        if key != previous_key or previous_day is None or dt != previous_day + timedelta(days=1):
            status_before = onset = None
        previous_key, previous_day = key, dt
        for hour, status in enumerate(statuses):
            absolute = dt.toordinal() * 24 + hour
            if status == 1 and status_before == 0:
                onset = absolute if dt >= start else None
            elif status == 0:
                if status_before == 1 and onset is not None and start <= dt <= origin:
                    for group in (("network", None), ("store_id", store), ("first_category_id", category)):
                        totals[group][0] += absolute - onset
                        totals[group][1] += 1
                onset = None
            elif status not in (0, 1):
                onset = None
            status_before = status
    return totals


def recovery_profile(report: dict, history, cohort, lookback: int = RECOVERY_LOOKBACK) -> dict:
    """Почасовые переходы 1→0 в исторических статусах прогнозируемой когорты.

    Считаем соседние часы наблюдений, включая 05→06, и переход 23→00
    между строго соседними календарными днями одной пары.
    Пропущенные дни и статусы не заполняются. Вероятность условна на
    дефицит в предыдущий час; объём — наблюдавшиеся восстановления в сутки,
    а не количество единиц поставки. Не читаем закрытый месяц.
    """
    import polars as pl
    origin = date.fromisoformat(report["holdout"]["origin"])
    start = origin - timedelta(days=lookback - 1)
    calendar_day = report.get("target_window", TARGET_WINDOW) == "cycle"
    hours = CYCLE_HOURS if calendar_day else [*range(OPEN_HOUR, CLOSE_HOUR), 0]
    slot_for = lambda h: h if calendar_day else (h - OPEN_HOUR) % 24
    # Отдельный профиль первого ночного дефицита для графика:
    # среди пар без единого дефицита с начала целевого окна до предыдущего часа.
    # Не смешиваем его со статистикой восстановлений 1→0.
    night_hours = [*range(CLOSE_HOUR, 24), *range(OPEN_HOUR)]
    cohort = cohort.select("store_id", "product_id", "first_category_id").unique()
    if cohort.select("store_id", "product_id").unique().height != cohort.height:
        raise ValueError("Неоднозначная категория в когорте прогноза")
    status = lambda h: pl.col("observed_status").list.get(h, null_on_oob=True)
    expressions = []
    cols = []
    for h in hours:
        prev, cur = (pl.col("_previous_23") if h == 0 else status(h-1)), status(h)
        valid = prev.is_in([0, 1]) & cur.is_in([0, 1])
        prior = valid & (prev == 1)
        recovered = prior & (cur == 0)
        for prefix, exp in (("valid", valid), ("prior", prior), ("rec", recovered)):
            col = f"{prefix}_{h}"
            expressions.append(exp.fill_null(False).cast(pl.Int64).sum().alias(col))
            cols.append(col)
    # Для старого режима open ночной профиль 00:00–05:00 требует истории предшествующего дня.
    # Отсутствие хотя бы одного статуса исключает пару из знаменателя.
    day_clear = pl.all_horizontal([(status(h) == 0).fill_null(False) for h in range(OPEN_HOUR, 24)])
    for h in night_hours:
        if calendar_day:
            clear = pl.all_horizontal([(status(j) == 0).fill_null(False) for j in range(h)]) if h else pl.lit(True)
        elif h >= CLOSE_HOUR:
            clear = pl.all_horizontal([(status(j) == 0).fill_null(False) for j in range(OPEN_HOUR, h)])
        else:
            clear = pl.col("_previous_clear").fill_null(False)
            for j in range(h):
                clear = clear & (status(j) == 0).fill_null(False)
            # Начало ночного цикла должно попадать в сам период истории.
            clear = clear & (pl.col("dt") > start)
        eligible = clear & status(h).is_in([0, 1])
        for prefix, exp in (("night_at_risk", eligible), ("night_onset", eligible & (status(h) == 1))):
            col = f"{prefix}_{h}"
            expressions.append(exp.fill_null(False).cast(pl.Int64).sum().alias(col))
            cols.append(col)
    # Polars 1.26: streaming MultiScan может падать на разветвлении плана
    # с Hive-партициями и разными наборами проецируемых колонок.
    # Читаем только ключи и статусы за ограниченный период один раз,
    # затем обе ветви self-join работают с одним материализованным срезом.
    rows = (history.filter(pl.col("dt").is_between(start - timedelta(days=1), origin))
            .select("dt", "store_id", "product_id", "observed_status")
            .join(cohort.lazy(), on=["store_id", "product_id"], how="inner")
            .collect(engine="in-memory"))
    episode_stats = _recovery_episodes(rows, start, origin)
    rows = rows.lazy()
    previous = rows.select(
        (pl.col("dt") + pl.duration(days=1)).alias("dt"), "store_id", "product_id",
        status(23).alias("_previous_23"), day_clear.alias("_previous_clear"))
    daily = (rows.filter(pl.col("dt").is_between(start, origin))
             .join(previous, on=["dt", "store_id", "product_id"], how="left")
             .group_by("dt", "store_id", "first_category_id")
             .agg(pl.len().cast(pl.Int64).alias("pair_days"), *expressions)
             .collect(engine="in-memory"))

    def summarize(key=None):
        grouped = daily.group_by(key).agg(pl.col("dt").n_unique().alias("days"),
                    pl.col("pair_days").sum(), *[pl.col(c).sum() for c in cols]) if key else daily.select(
                    pl.col("dt").n_unique().alias("days"), pl.col("pair_days").sum(),
                    *[pl.col(c).sum() for c in cols])
        for r in grouped.to_dicts():
            n = r["days"]
            events = []
            for h in hours:
                rec, prior = r[f"rec_{h}"], r[f"prior_{h}"]
                events.append({"slot": slot_for(h), "hour": h, "restored": rec,
                               "previous_deficit": prior, "observed": r[f"valid_{h}"],
                               "mean_restored": rec/n if n else 0,
                               "probability": rec/prior if prior else None})
            night = [{"slot": slot_for(h), "hour": h,
                      "at_risk": r[f"night_at_risk_{h}"], "onsets": r[f"night_onset_{h}"],
                      "probability": r[f"night_onset_{h}"]/r[f"night_at_risk_{h}"] if r[f"night_at_risk_{h}"] else None}
                     for h in night_hours]
            wait, episodes = episode_stats[(key, r[key]) if key else ("network", None)]
            result = {"days": n, "pair_days": r["pair_days"], "hours": events,
                      "mean_wait_hours": wait/episodes if episodes else None,
                      "complete_episodes": episodes, "night_onset": night}
            if key:
                result["id"] = r[key]
            yield result

    return {"version": 1, "run_id": report["run_id"], "start": str(start), "end": str(origin),
            "source": report.get("source", "real"), "lookback": lookback,
            "network": next(summarize()), "categories": sorted(summarize("first_category_id"), key=lambda r:r["id"]),
            "stores": sorted(summarize("store_id"), key=lambda r:r["id"])}


def materialize_recovery(report: dict) -> Path:
    import polars as pl
    folder = ART / report["run_id"]
    origin = date.fromisoformat(report["holdout"]["origin"])
    start = origin - timedelta(days=RECOVERY_LOOKBACK - 1)
    cohort = (pl.scan_parquet(folder / "analytics_month.parquet")
              .filter(pl.col("horizon") == 1).select("store_id", "product_id", "first_category_id").collect())
    if cohort.height != report["summary"]["pairs"]:
        raise ValueError("Когорта восстановления не совпадает с прогнозом")
    history = pl.scan_parquet(PROCESSED / "features" / "**" / "*.parquet", hive_partitioning=True)
    # Один предшествующий день нужен только для перехода 23→00.
    prev_start = start - timedelta(days=1)
    if "month" in history.collect_schema():
        history = history.filter(pl.col("month").is_between(prev_start.year*100+prev_start.month, origin.year*100+origin.month))
    result = recovery_profile(report, history, cohort)
    # Отдельная модель спроса: не меняет классификатор дефицита и не читает Test.
    from .model import category_demand_profile
    demand_start = origin - timedelta(days=83)
    demand_history = pl.scan_parquet(PROCESSED / "features" / "**" / "*.parquet", hive_partitioning=True)
    if "month" in demand_history.collect_schema():
        demand_history = demand_history.filter(pl.col("month").is_between(demand_start.year*100+demand_start.month, origin.year*100+origin.month))
    result["category_demand"] = category_demand_profile(report, demand_history, cohort)
    path = folder / "recovery_profile.json"
    atomic_json(path, result)
    return path
