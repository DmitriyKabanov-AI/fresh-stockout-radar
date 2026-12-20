"""Команды проекта. Полный расчёт: python -m scripts.cli all (контейнер notebook)."""
from __future__ import annotations

import argparse
import logging
import os
import time

from . import config as cfg
from . import storage

log = logging.getLogger("radar")


def prepare(mode: str = "real", publish: bool = True) -> dict:
    """Spark: проверка, факты, признаки. Затем загрузка фактов в ClickHouse."""
    from spark.prepare import run

    with storage.pipeline_lock():
        meta = run(mode)
        if publish:
            for table, rows in (("hourly", meta["hourly_rows"]),
                                ("daily", meta["quality"]["rows_valid"])):
                started = time.perf_counter()
                storage.publish_facts(table, rows)
                meta["stages"].append({
                    "stage": f"Загрузка {table} в ClickHouse", "kind": "storage",
                    "expression": f"EXCHANGE TABLES {table} AND {table}_stage",
                    "inputs": f"processed/{table}", "output": f"{storage.DATABASE}.{table}",
                    "rows": rows, "seconds": round(time.perf_counter() - started, 3)})
            storage.atomic_json(cfg.ART / "spark.json", meta)
    return meta


def train(asof: str | None = None, publish: bool = True, random_forest: bool | None = None) -> dict:
    from .model import run

    path = cfg.ART / "spark.json"
    if not path.is_file():
        raise RuntimeError("Нет признаков Spark. Сначала выполните prepare.")
    meta = storage.read_json(path)
    if "quality" not in meta:
        raise RuntimeError("Признаки посчитаны прежней версией проекта. Повторите prepare.")
    if meta["target_window"] != cfg.TARGET_WINDOW:
        raise RuntimeError(f"Признаки посчитаны для TARGET_WINDOW={meta['target_window']}, "
                           f"сейчас {cfg.TARGET_WINDOW}. Повторите prepare.")
    with storage.pipeline_lock():
        return run(meta, asof=asof, publish=publish, random_forest=random_forest)


def submit(asof: str | None = None, timeout: int = 6 * 3600, *, random_forest: bool | None = None) -> str:
    """Отправляет обучение в engine: там память под модели, в notebook её нет."""
    import requests

    base = os.getenv("ENGINE_URL", "http://engine:8001")
    response = requests.post(f"{base}/jobs", json={"asof": asof, "random_forest": random_forest}, timeout=30)
    response.raise_for_status()
    job = response.json()["job_id"]
    log.info("Задача обучения %s", job)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        state = requests.get(f"{base}/jobs/{job}", timeout=30).json()
        if state["state"] == "success":
            return job
        if state["state"] == "failed":
            raise RuntimeError("Обучение не завершилось:\n" + "\n".join(state["log_tail"]))
        time.sleep(5)
    raise TimeoutError(f"Обучение {job} не завершилось за {timeout // 3600} ч")


def verify() -> dict:
    from spark.metrics import run
    result = run()
    log.info("Spark SQL и отчёт совпадают, расхождение %.1e", result["max_difference"])
    return result


def demo(random_forest: bool | None = None) -> dict:
    """Полный расчёт на синтетике без ClickHouse, для разработки."""
    from . import synthetic

    log.info("Синтетических строк: %s", synthetic.write())
    prepare("demo", publish=False)
    report = train(publish=False, random_forest=random_forest)
    verify()
    return report


def summary(report: dict) -> None:
    best = next(m for m in report["models"] if m["champion"])
    log.info("Расчёт %s: данные до %s, прогноз на %s", report["run_id"][:8], report["asof"],
             report["target_date"])
    log.info("Рабочая модель %s, ROC-AUC %.4f, цена ошибок %.0f на 1000", best["name"],
             best["metrics"]["roc_auc"], best["metrics"]["cost_per_1000"])


def spark_stage(stage: str) -> dict:
    """Jupyter отправляет задачи в engine. В тестах можно использовать локальный Spark."""
    if os.getenv("SPARK_JOB_URL"):
        from .spark_job_client import run_spark_job
        return run_spark_job(stage)
    return {"prepare": prepare, "verify": verify}[stage]()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("py4j").setLevel(logging.WARNING)
    parser = argparse.ArgumentParser(prog="scripts.cli", description=__doc__)
    parser.add_argument("command", choices=["init-db", "download", "prepare", "train", "submit",
                                            "verify", "all", "demo"])
    parser.add_argument("--asof", help="дата расчёта ГГГГ-ММ-ДД, по умолчанию последняя")
    parser.add_argument("--random-forest", action=argparse.BooleanOptionalAction, default=None,
                        help="добавить XGBRF к четырём основным моделям")
    args = parser.parse_args()

    if args.command == "init-db":
        from .upgrade import migrate_run
        with storage.pipeline_lock():
            moved = migrate_run(cfg.ROOT)
            if moved:
                log.info("Модели перенесены в %s", moved)
        log.info("ClickHouse готов: %s", ", ".join(storage.ensure_schema()))
    elif args.command == "download":
        log.info("Загружено строк: %s", f"{storage.download_dataset()['rows']:,}")
    elif args.command in ("prepare", "verify"):
        spark_stage(args.command)
    elif args.command == "train":
        summary(train(args.asof, random_forest=args.random_forest))
    elif args.command == "submit":
        submit(args.asof, random_forest=args.random_forest)
    elif args.command == "demo":
        summary(demo(args.random_forest))
    else:
        storage.download_dataset()
        spark_stage("prepare")
        submit(args.asof, random_forest=args.random_forest)
        spark_stage("verify")
        summary(storage.read_json(cfg.ART / "report.json"))


if __name__ == "__main__":
    main()
