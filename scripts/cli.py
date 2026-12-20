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


def train(asof: str | None = None, publish: bool = True) -> dict:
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
        return run(meta, asof=asof, publish=publish)


def submit(asof: str | None = None, timeout: int = 6 * 3600) -> str:
    """Отправляет обучение в engine: там память под модели, в notebook её нет."""
    import requests

    base = os.getenv("ENGINE_URL", "http://engine:8001")
    response = requests.post(f"{base}/jobs", json={"asof": asof}, timeout=30)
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


def demo() -> dict:
    """Полный расчёт на синтетике без ClickHouse, для разработки."""
    from . import synthetic

    log.info("Синтетических строк: %s", synthetic.write())
    prepare("demo", publish=False)
    report = train(publish=False)
    verify()
    return report


def summary(report: dict) -> None:
    best = next(m for m in report["models"] if m["champion"])
    log.info("Расчёт %s: данные до %s, прогноз на %s", report["run_id"][:8], report["asof"],
             report["target_date"])
    log.info("Рабочая модель %s, ROC-AUC %.4f, цена ошибок %.0f на 1000", best["name"],
             best["metrics"]["roc_auc"], best["metrics"]["cost_per_1000"])


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("py4j").setLevel(logging.WARNING)
    parser = argparse.ArgumentParser(prog="scripts.cli", description=__doc__)
    parser.add_argument("command", choices=["init-db", "download", "prepare", "train", "submit",
                                            "verify", "all", "demo"])
    parser.add_argument("--asof", help="дата расчёта ГГГГ-ММ-ДД, по умолчанию последняя")
    args = parser.parse_args()

    if args.command == "init-db":
        log.info("ClickHouse готов: %s", ", ".join(storage.ensure_schema()))
    elif args.command == "download":
        log.info("Загружено строк: %s", f"{storage.download_dataset()['rows']:,}")
    elif args.command == "prepare":
        prepare()
    elif args.command == "train":
        summary(train(args.asof))
    elif args.command == "submit":
        submit(args.asof)
    elif args.command == "verify":
        verify()
    elif args.command == "demo":
        summary(demo())
    else:
        storage.download_dataset()
        prepare()
        submit(args.asof)
        verify()
        summary(storage.read_json(cfg.ART / "report.json"))


if __name__ == "__main__":
    main()
