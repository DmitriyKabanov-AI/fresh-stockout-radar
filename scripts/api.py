"""HTTP API дашборда. Только чтение; ML-библиотеки сюда не загружаются."""
import csv
import io
import threading
from collections import defaultdict
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.responses import Response

from . import __version__, config as cfg, storage, scenario

Sort = Literal["lost_demand", "probability", "expected_hours", "demand_forecast", "onset_slot", "oos_today"]
LIST_FIELDS = [c for c in storage.PREDICTION_COLS
               if c not in ("run_id", "onset_dist", "profile", "factors", "factor_values")]
_cache: dict = {"run_id": None, "rows": []}
_cache_lock = threading.Lock()


def load_report() -> dict:
    path = cfg.ART / "report.json"
    if not path.is_file():
        raise HTTPException(503, "Расчёта ещё нет. Запустите его по инструкции в README.")
    report = storage.read_json(path)
    if report.get("schema_version") != cfg.SCHEMA_VERSION:
        raise HTTPException(503, "Сохранён отчёт прежней версии (FreshRetailNet-50K). "
                                 "Запустите расчёт на FreshRetailNet-LT.")
    return report


def load_predictions(report: dict) -> list[dict]:
    """Прогнозы одного расчёта (десятки тысяч строк) держим в памяти:
    фильтры и сортировка отвечают без обращения к ClickHouse."""
    with _cache_lock:
        if _cache["run_id"] != report["run_id"]:
            if report["warehouse"]:
                with storage.clickhouse() as c:
                    result = c.query(
                        f"SELECT {','.join(storage.PREDICTION_COLS[1:])} FROM predictions "
                        "WHERE run_id={r:String}", parameters={"r": report["run_id"]})
                    rows = [dict(zip(result.column_names, r)) for r in result.result_rows]
                for r in rows:
                    r["target_date"] = str(r["target_date"])
                    for key in ("onset_dist", "profile", "factors", "factor_values"):
                        r[key] = list(r[key])
            else:
                rows = storage.read_json(cfg.ART / "predictions" / f"{report['run_id']}.json")
            if len(rows) != report["summary"]["pairs"]:
                raise HTTPException(503, "Прогнозы в хранилище не совпадают с отчётом.")
            _cache.update(run_id=report["run_id"], rows=rows)
        return _cache["rows"]


class Filters:
    def __init__(self, city: int | None = None, category: int | None = None,
                 store: int | None = None, product: int | None = None,
                 min_risk: Annotated[float, Query(ge=0, le=1)] = 0,
                 alerts_only: bool = False, observed_only: bool = False, before_slot: Annotated[int | None, Query(ge=0, le=23)] = None):
        self.equal = {k: v for k, v in {"city_id": city, "first_category_id": category,
                                        "store_id": store, "product_id": product}.items()
                      if v is not None}
        self.observed_only = observed_only
        self.min_risk, self.alerts_only, self.before_slot = min_risk, alerts_only, before_slot

    def apply(self, rows: list[dict]) -> list[dict]:
        return [r for r in rows
                if r["probability"] >= self.min_risk and (r["alert"] or not self.alerts_only)
                and (not self.observed_only or r["oos_today"] > 0)
                and (self.before_slot is None or r["onset_slot"] <= self.before_slot)
                and all(r[k] == v for k, v in self.equal.items())]


def ordered(rows: list[dict], sort: str, descending: bool) -> list[dict]:
    sign = -1 if descending else 1
    return sorted(rows, key=lambda r: (sign * r[sort], -r["lost_demand"],
                                       r["store_id"], r["product_id"]))


def grouped(rows: list[dict], key: str) -> list[dict]:
    groups: dict[int, list[dict]] = defaultdict(list)
    for r in rows:
        groups[r[key]].append(r)
    out = []
    for value, items in groups.items():
        slots = sorted(r["onset_slot"] for r in items if r["alert"])
        out.append({
            key: value, "city_id": items[0]["city_id"],
            "first_category_id": items[0]["first_category_id"],
            "pairs": len(items), "alerts": len(slots),
            "observed_stockouts": sum(r["oos_today"] > 0 for r in items),
            "mean_risk": sum(r["probability"] for r in items) / len(items),
            "expected_hours": sum(r["expected_hours"] for r in items),
            "lost_demand": sum(r["lost_demand"] for r in items),
            "demand": sum(r["demand_forecast"] for r in items),
            "median_onset": slots[len(slots) // 2] if slots else None,
        })
    return sorted(out, key=lambda r: -r["lost_demand"])


Report = Annotated[dict, Depends(load_report)]


def create_api() -> FastAPI:
    app = FastAPI(title="Fresh Stockout Radar", version=__version__,
                  description="Прогноз дефицита скоропортящихся товаров до следующей поставки.")

    @app.get("/health")
    def health():
        return {"status": "ok", "version": __version__}

    @app.get("/status")
    def status():
        """Что уже готово: интерфейс показывает это, пока расчёта нет."""
        def current(name: str, key: str, value) -> bool:
            path = cfg.ART / name
            return path.is_file() and storage.read_json(path).get(key) == value

        jobs = sorted((cfg.ART / "jobs").glob("*.json"), key=lambda p: p.stat().st_mtime)
        return {
            "downloaded": current("download.json", "repo_id", cfg.DATASET_REPO),
            "prepared": current("spark.json", "dataset", cfg.DATASET_REPO),
            "reported": current("report.json", "schema_version", cfg.SCHEMA_VERSION),
            "job": storage.read_json(jobs[-1])["state"] if jobs else None,
        }

    @app.get("/report")
    def report(r: Report):
        return {**r, "labels": storage.read_reference_labels()}

    @app.get("/eda")
    def eda(r: Report):
        meta = storage.read_json(cfg.ART / "spark.json")
        checked = cfg.ART / "spark_metrics.json"
        check = storage.read_json(checked) if checked.is_file() else None
        return {"profile": storage.read_json(cfg.ART / "eda.json"), "spark": meta,
                "check": check if check and check["run_id"] == r["run_id"] else None}

    @app.get("/predictions")
    def predictions(r: Report, f: Annotated[Filters, Depends()], sort: Sort = "lost_demand",
                    descending: bool = True, limit: Annotated[int, Query(ge=1, le=200)] = 50,
                    offset: Annotated[int, Query(ge=0)] = 0):
        rows = ordered(f.apply(load_predictions(r)), sort, descending)
        return {"run_id": r["run_id"], "total": len(rows),
                "alerts": sum(x["alert"] for x in rows),
                "observed_stockouts": sum(x["oos_today"] > 0 for x in rows),
                "observed_hours": sum(x["oos_today"] for x in rows),
                "lost_demand": sum(x["lost_demand"] for x in rows),
                "rows": [{k: x[k] for k in LIST_FIELDS} for x in rows[offset:offset + limit]]}

    @app.get("/scenario")
    def simulate(r: Report, f: Annotated[Filters, Depends()],
                 days: Annotated[int, Query(ge=1, le=30)] = 7,
                 threshold: Annotated[float | None, Query(ge=0, le=1)] = None,
                 group_by: Literal["category", "product", "store"] = "product"):
        """Forecast on the selected cycle and expected pair-days over the interval."""
        all_rows = load_predictions(r)
        rows = f.apply(all_rows)
        try:
            profiles = scenario.profiles_for(r, all_rows) if days > 1 and rows else {}
        except FileNotFoundError as exc:
            raise HTTPException(503, f"{exc} Для прогноза на несколько дней нужны данные этого расчёта. "
                                     "Выберите «День» или восстановите data/processed/features.") from exc
        return scenario.forecast(r, rows, profiles, days,
                                 r["cost"]["threshold"] if threshold is None else threshold, group_by)

    @app.get("/predictions.csv")
    def export(r: Report, f: Annotated[Filters, Depends()], sort: Sort = "lost_demand",
               descending: bool = True):
        """Выгрузка для Excel: разделитель «;», дробная часть через запятую."""
        columns = {"target_date": "Дата", "city_id": "Город", "store_id": "Магазин",
                   "product_id": "Товар", "oos_today": "Факт часов дефицита", "probability": "Риск",
                   "onset_slot": "Закончится около", "expected_hours": "Часов без товара",
                   "lost_demand": "Потери спроса", "demand_forecast": "Прогноз спроса"}
        buffer = io.StringIO()
        writer = csv.writer(buffer, delimiter=";")
        writer.writerow(columns.values())
        for x in ordered(f.apply(load_predictions(r)), sort, descending):
            writer.writerow([
                cfg.cycle_label(x[k]) if k == "onset_slot"
                else f"{x[k]:.4f}".replace(".", ",") if isinstance(x[k], float) else x[k]
                for k in columns])
        name = f"stockout_{r['target_date']}.csv"
        return Response("\ufeff" + buffer.getvalue(), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/pairs/{store}/{product}")
    def pair(r: Report, store: int, product: int,
             days: Annotated[int, Query(ge=7, le=180)] = 42):
        row = next((x for x in load_predictions(r)
                    if x["store_id"] == store and x["product_id"] == product), None)
        if row is None:
            raise HTTPException(404, "Для этой пары нет прогноза")
        return {"prediction": row, "history": history(r, store, product, days)}

    @app.get("/stores")
    def stores(r: Report, city: int | None = None):
        rows = load_predictions(r)
        return grouped([x for x in rows if city is None or x["city_id"] == city], "store_id")

    @app.get("/products")
    def products(r: Report, category: int | None = None):
        rows = load_predictions(r)
        return grouped([x for x in rows if category is None
                        or x["first_category_id"] == category], "product_id")

    return app


def history(report: dict, store: int, product: int, days: int) -> list[dict]:
    if report["warehouse"]:
        with storage.clickhouse() as c:
            rows = c.query(
                "SELECT dt, sales, oos_hours, activity FROM daily WHERE store_id={s:UInt32} "
                "AND product_id={p:UInt32} AND dt<={d:Date} ORDER BY dt DESC LIMIT {n:UInt32}",
                parameters={"s": store, "p": product, "d": report["asof"], "n": days}).result_rows
    else:
        from datetime import date

        import polars as pl
        rows = (pl.scan_parquet(cfg.PROCESSED / "daily" / "**" / "*.parquet")
                .filter((pl.col("store_id") == store) & (pl.col("product_id") == product)
                        & (pl.col("dt") <= date.fromisoformat(report["asof"])))
                .sort("dt", descending=True).head(days)
                .select("dt", "sales", "oos_hours", "activity").collect().rows())
    return [{"date": str(d), "sales": round(float(s), 4), "oos_hours": int(o), "activity": int(a)}
            for d, s, o, a in reversed(rows)]
