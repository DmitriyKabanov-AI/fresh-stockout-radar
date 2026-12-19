"""ClickHouse transport and idempotent database bootstrap."""
import os
from pathlib import Path

from .config import DATA, ROOT

_SCHEMA_READY = False


def _connect(database: str):
    import clickhouse_connect
    return clickhouse_connect.get_client(
        host=os.getenv("CH_HOST", "clickhouse"),
        port=int(os.getenv("CH_PORT", "8123")),
        username=os.getenv("CH_USER", "radar"),
        password=os.getenv("CH_PASSWORD", "radar_local"),
        database=database,
        connect_timeout=15,
        send_receive_timeout=300,
    )


def ensure_schema():
    """Create radar DB/tables even when an existing Docker volume skipped init scripts."""
    sql_path = ROOT / "db" / "init" / "01-schema.sql"
    if not sql_path.is_file():
        raise FileNotFoundError(f"Не найден файл схемы ClickHouse: {sql_path}")

    c = _connect("default")
    try:
        # The CLICKHOUSE_DB environment variable is applied only on a fresh data volume.
        c.command("CREATE DATABASE IF NOT EXISTS radar ENGINE = Atomic")
        for statement in sql_path.read_text(encoding="utf-8").split(";"):
            statement = statement.strip()
            if statement:
                c.command(statement)
        tables = c.query(
            "SELECT name FROM system.tables WHERE database = 'radar' ORDER BY name"
        ).result_rows
        required = {"hourly", "hourly_stage", "predictions", "daily_stockouts"}
        present = {row[0] for row in tables}
        missing = sorted(required - present)
        if missing:
            raise RuntimeError(f"Схема ClickHouse не полная; отсутствуют: {missing}")
        return {"database": "radar", "tables": sorted(present)}
    finally:
        c.close()


def client():
    global _SCHEMA_READY
    if not _SCHEMA_READY:
        ensure_schema()
        _SCHEMA_READY = True
    return _connect("radar")


def publish_hourly():
    import pyarrow as pa
    import pyarrow.parquet as pq
    from datetime import date

    c = client()
    try:
        c.command("TRUNCATE TABLE hourly_stage")
        # Spark partitions dt in directory names; stream row groups in bounded batches.
        paths = sorted((DATA / "processed" / "hourly").rglob("*.parquet"))
        total = 0
        for file in paths:
            dt = date.fromisoformat(file.parent.name.split("=", 1)[1])
            reader = pq.ParquetFile(file)
            for batch in reader.iter_batches(batch_size=65536):
                tab = pa.Table.from_batches([batch])
                tab = tab.append_column("dt", pa.array([dt] * len(tab), type=pa.date32()))
                c.insert_arrow("hourly_stage", tab)
                total += len(tab)
        if not total:
            raise RuntimeError("Нет почасовых строк для публикации")
        stored = c.query("SELECT count() FROM hourly_stage").result_rows[0][0]
        if stored != total:
            raise RuntimeError(f"Несовпадение почасовых строк: ожидалось {total}, получено {stored}")
        c.command("EXCHANGE TABLES hourly AND hourly_stage")
        c.command("TRUNCATE TABLE hourly_stage")
        return total
    finally:
        c.close()


COLS = [
    "run_id", "target_date", "city_id", "store_id", "product_id",
    "first_category_id", "probability", "expected_hours", "conditional_hours",
    "lost_demand", "demand_forecast", "profile", "sales_today", "oos_today",
    "history_days",
]


def publish_predictions(run_id, rows):
    from datetime import date

    c = client()
    try:
        for i in range(0, len(rows), 10000):
            batch = []
            for r in rows[i:i + 10000]:
                batch.append([
                    run_id, date.fromisoformat(r["target_date"]),
                    *[r[k] for k in COLS[2:]],
                ])
            c.insert("predictions", batch, column_names=COLS)
        n = c.query(
            "SELECT count() FROM predictions WHERE run_id={rid:String}",
            parameters={"rid": run_id},
        ).result_rows[0][0]
        if n != len(rows):
            raise RuntimeError(f"Несовпадение числа прогнозов: ожидалось {len(rows)}, получено {n}")
    finally:
        c.close()
