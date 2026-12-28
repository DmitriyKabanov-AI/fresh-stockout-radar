"""HTTP API дашборда. Только чтение; ML-библиотеки сюда не загружаются."""
import csv
import io
import threading
from datetime import date, timedelta
from collections import defaultdict
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.responses import Response

from . import __version__, storage
cfg = scenario = storage

Sort = Literal["lost_demand", "probability", "expected_hours", "demand_forecast", "onset_slot", "oos_today"]
LIST_FIELDS = [c for c in storage.PREDICTION_COLS
               if c not in ("run_id", "onset_dist", "profile", "factors", "factor_values")]
_cache: dict = {"run_id": None, "rows": []}
_cache_lock = threading.Lock()
_analytics_cache: dict = {"key": None, "rows": []}
_availability_month_cache: dict = {"key": None, "data": None}
_availability_month_lock = threading.Lock()
Horizon = Annotated[int | None, Query(ge=1, le=30)]
Threshold = Annotated[float | None, Query(ge=0, le=1)]


def load_report() -> dict:
    path = cfg.ART / "report.json"
    if not path.is_file():
        raise HTTPException(503, "Расчёта ещё нет. Запустите его по инструкции в README.")
    report = storage.read_json(path)
    if (report.get("schema_version") != cfg.SCHEMA_VERSION
            or report.get("feature_window_version") != cfg.FEATURE_WINDOW_VERSION
            or report.get("target_window") != cfg.TARGET_WINDOW):
        raise HTTPException(503, "Сохранён отчёт прежней версии. Запустите prepare и train для календарных суток 00:00–23:59.")
    if report.get("target_window") != "cycle":
        raise HTTPException(503, "Для календарного дашборда нужен TARGET_WINDOW=cycle. Повторите prepare и train.")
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


def analytics_date(report: dict, horizon: int) -> str:
    holdout = report.get("holdout") or {}
    if not 1 <= horizon <= holdout.get("days", 0):
        raise HTTPException(422, "Дата вне закрытого периода прогноза")
    return str(date.fromisoformat(holdout["origin"]) + timedelta(days=horizon))


def dated_predictions(report: dict, horizon: int | None, threshold: float | None = None) -> list[dict]:
    """Без horizon API сохраняет исходный контракт, в том числе фильтры сценария."""
    if horizon is None:
        return load_predictions(report)
    target = analytics_date(report, horizon)
    path = cfg.ART / report["run_id"] / "analytics_month.parquet"
    if not path.is_file():
        raise HTTPException(503, "Срезы месяца ещё не готовы. Выполните в engine: python -m scripts.engine analytics")
    import polars as pl
    with _cache_lock:
        key = (report["run_id"], horizon, path.stat().st_mtime_ns)
        if _analytics_cache["key"] != key:
            rows = pl.scan_parquet(path).filter(pl.col("horizon") == horizon).drop("horizon").collect().to_dicts()
            if len(rows) != report["summary"]["pairs"] or any(str(row["target_date"]) != target for row in rows):
                raise HTTPException(503, "Срез не соответствует сохранённому расчёту")
            for row in rows:
                row["target_date"] = target
            _analytics_cache.update(key=key, rows=rows)
        cached = _analytics_cache["rows"]
    t = report["cost"]["threshold"] if threshold is None else threshold
    return [{**row, "alert": int(row["probability"] >= t)} for row in cached]


def observed(rows: list[dict]) -> dict:
    known = [row["oos_today"] for row in rows if row["oos_today"] is not None]
    return {"observed_pairs": len(known),
            "observed_stockouts": sum(v > 0 for v in known) if known or not rows else None,
            "observed_hours": sum(known) if known or not rows else None}


def load_recovery(report: dict) -> dict | None:
    path = cfg.ART / report["run_id"] / "recovery_profile.json"
    if not path.is_file():
        return None
    data = storage.read_json(path)
    if (data.get("version") != 1 or data.get("run_id") != report["run_id"]
            or data.get("end") != report["holdout"]["origin"]):
        return None
    # Магазинные сводки остаются в артефакте, чтобы не раздувать каждый HTTP-ответ.
    return {k:v for k,v in data.items() if k != "stores"}


def add_availability(cats, category, value, probability, onset_dist, slots):
    """Единый расчёт сегментов наличия для дневного и месячного графика."""
    cat = cats.get(category)
    if cat is None:
        cat = {"category_id": category, "fact": [0, 0, 0, 0],
               "forecast": [[0.0, 0.0, 0.0, 0.0] for _ in range(slots)]}
        cats[category] = cat
    high_risk = probability >= 0.5
    fact_ix = 3 if value is None else 2 if value > 0 else 1 if high_risk else 0
    cat["fact"][fact_ix] += 1
    cumul = 0.0
    for i, v in enumerate(onset_dist):
        cumul += v
        out = probability * min(1.0, max(0.0, cumul))
        cat["forecast"][i][2] += out
        cat["forecast"][i][1 if high_risk else 0] += 1 - out


def analytics_availability_month(report: dict) -> dict:
    """Компактный ряд всех дней из сохранённых прогнозов, без пересчёта модели."""
    import polars as pl
    path = cfg.ART / report["run_id"] / "analytics_month.parquet"
    if not path.is_file():
        raise HTTPException(503, "Срезы месяца ещё не готовы. Выполните в engine: python -m scripts.engine analytics")
    days = report["holdout"]["days"]
    slots = len(report["day_curve"])
    dates = {h: analytics_date(report, h) for h in range(1, days + 1)}
    key = (report["run_id"], path.stat().st_mtime_ns, days, slots)
    with _availability_month_lock:
        if _availability_month_cache["key"] == key:
            return _availability_month_cache["data"]
        groups = {h: {} for h in dates}
        counts = dict.fromkeys(dates, 0)
        totals = {h: {"demand": 0.0, "lost_demand": 0.0} for h in dates}
        # Только необходимые поля, без массивов профиля, SHAP и других метрик.
        frame = pl.scan_parquet(path).select(
            "horizon", "target_date", "first_category_id", "oos_today", "probability", "onset_dist", "demand_forecast", "lost_demand"
        ).collect()
        for h, target, category, value, probability, onset, demand, loss in frame.iter_rows():
            if h not in dates or str(target) != dates[h] or len(onset) != slots:
                raise HTTPException(503, "Месячный срез не соответствует сохранённому расчёту")
            counts[h] += 1
            totals[h]["demand"] += demand
            totals[h]["lost_demand"] += loss
            add_availability(groups[h], category, value, probability, onset, slots)
        if any(n != report["summary"]["pairs"] for n in counts.values()):
            raise HTTPException(503, "Месячный срез неполный")
        result = {"run_id": report["run_id"], "days": [
            {"horizon": h, "target_date": dates[h], "categories": list(groups[h].values()), **totals[h]}
            for h in dates
        ]}
        _availability_month_cache.update(key=key, data=result)
        return result


def analytics_dashboard(report: dict, horizon: int, threshold: float | None, rows: list[dict]) -> dict:
    """Сводки по выбранному срезу. Факт — целевой интервал из сохранённой модели, не live-остатки."""
    import polars as pl
    t = report["cost"]["threshold"] if threshold is None else threshold
    path = cfg.ART / report["run_id"] / "analytics_month.parquet"
    trend = (pl.scan_parquet(path)
             .filter(pl.col("horizon").is_between(max(1, horizon - 11), horizon))
             .group_by("horizon").agg(
                 pl.col("oos_today").count().alias("observed_pairs"),
                 (pl.col("oos_today") > 0).sum().alias("observed_stockouts"),
                 pl.col("oos_today").sum().alias("observed_hours"),
                 (pl.col("probability") >= t).sum().alias("alerts"),
                 pl.col("lost_demand").sum().alias("lost_demand"),
                 pl.col("demand_forecast").sum().alias("demand"))
             .sort("horizon").collect().to_dicts())
    for item in trend:
        item["date"] = analytics_date(report, item.pop("horizon"))
        if not item["observed_pairs"]:
            item["observed_stockouts"] = item["observed_hours"] = None
        item["loss_rate"] = item.pop("lost_demand") / item["demand"] if item["demand"] else None
        del item["demand"]

    slots = len(report["day_curve"])
    cats = {}
    stores = {}
    for row in rows:
        category = row["first_category_id"]
        value = row["oos_today"]
        # Порог предупреждения не меняет группы наличия.
        add_availability(cats, category, value, row["probability"], row["onset_dist"], slots)
        for cat_id in (None, category):
            key = row["store_id"], cat_id
            store = stores.setdefault(key, {"store_id": row["store_id"], "city_id": row["city_id"],
                "category_id": cat_id, "pairs": 0, "observed_pairs": 0, "observed_stockouts": 0,
                "observed_hours": 0, "lost_demand": 0.0, "demand": 0.0})
            store["pairs"] += 1
            if value is not None:
                store["observed_pairs"] += 1
                store["observed_stockouts"] += int(value > 0)
                store["observed_hours"] += value
            store["lost_demand"] += row["lost_demand"]
            store["demand"] += row["demand_forecast"]
    known = [r for r in rows if r["oos_today"] is not None]
    return {"trend": trend, "categories": list(cats.values()), "stores": list(stores.values()),
            "observed_stores": len({r["store_id"] for r in known}),
            "observed_categories": len({r["first_category_id"] for r in known}),
            "recovery": load_recovery(report)}



def analytics_summary(report: dict, horizon: int, threshold: float | None) -> dict:
    rows = dated_predictions(report, horizon, threshold)
    totals = {"pairs": len(rows), **{name: len({r[key] for r in rows})
               for name, key in (("stores", "store_id"), ("products", "product_id"), ("cities", "city_id"))},
              "alerts": sum(r["alert"] for r in rows),
              **{name: sum(r[key] for r in rows) for name, key in (
                    ("expected_stockouts", "probability"), ("expected_hours", "expected_hours"),
                    ("lost_demand", "lost_demand"), ("demand", "demand_forecast"))}}
    # CDF по часам для выбранного горизонта, а не для первого дня.
    curve = [0.0] * len(report["day_curve"])
    for row in rows:
        cumul = 0.0
        for i, v in enumerate(row["onset_dist"]):
            cumul += v
            curve[i] += row["probability"] * min(1.0, cumul)
    return {"run_id": report["run_id"], "target_date": analytics_date(report, horizon),
            "summary": totals, **observed(rows),
            "dashboard": analytics_dashboard(report, horizon, threshold, rows), "day_curve": [
                {"slot": i, "label": point["label"], "pairs": v}
                for i, (point, v) in enumerate(zip(report["day_curve"], curve))]}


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
                and (not self.observed_only or (r["oos_today"] or 0) > 0)
                and (self.before_slot is None or r["onset_slot"] <= self.before_slot)
                and all(r[k] == v for k, v in self.equal.items())]


def ordered(rows: list[dict], sort: str, descending: bool) -> list[dict]:
    sign = -1 if descending else 1
    return sorted(rows, key=lambda r: (r[sort] is None, sign * (r[sort] or 0), -r["lost_demand"],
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
            **observed(items),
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
                  description="Прогноз дефицита скоропортящихся товаров в суточном цикле 00:00–23:59 выбранного дня.")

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
            "prepared": current("spark.json", "dataset", cfg.DATASET_REPO) and current("spark.json", "feature_window_version", cfg.FEATURE_WINDOW_VERSION),
            "reported": current("report.json", "schema_version", cfg.SCHEMA_VERSION) and current("report.json", "feature_window_version", cfg.FEATURE_WINDOW_VERSION) and current("report.json", "target_window", "cycle"),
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
                    offset: Annotated[int, Query(ge=0)] = 0,
                    horizon: Horizon = None, threshold: Threshold = None):
        rows = ordered(f.apply(dated_predictions(r, horizon, threshold)), sort, descending)
        return {"run_id": r["run_id"], "total": len(rows),
                "alerts": sum(x["alert"] for x in rows),
                **observed(rows),
                "lost_demand": sum(x["lost_demand"] for x in rows),
                "rows": [{k: x[k] for k in LIST_FIELDS} for x in rows[offset:offset + limit]]}

    @app.get("/analytics")
    def analytics(r: Report, horizon: Annotated[int, Query(ge=1, le=30)], threshold: Threshold = None):
        return analytics_summary(r, horizon, threshold)

    @app.get("/analytics/availability-month")
    def availability_month(r: Report):
        return analytics_availability_month(r)

    @app.get("/scenario")
    def simulate(r: Report, f: Annotated[Filters, Depends()],
                 days: Annotated[int, Query(ge=1, le=30)] = 7,
                 threshold: Annotated[float | None, Query(ge=0, le=1)] = None,
                 group_by: Literal["category", "product", "store"] = "product"):
        """Forecast on the selected cycle and expected pair-days over the interval."""
        all_rows = load_predictions(r)
        rows = f.apply(all_rows)
        try:
            return scenario.forecast(r, rows, days,
                                     r["cost"]["threshold"] if threshold is None else threshold, group_by)
        except FileNotFoundError as exc:
            raise HTTPException(503, str(exc)) from exc

    @app.get("/predictions.csv")
    def export(r: Report, f: Annotated[Filters, Depends()], sort: Sort = "lost_demand",
               descending: bool = True, horizon: Horizon = None, threshold: Threshold = None):
        """Выгрузка для Excel: разделитель «;», дробная часть через запятую."""
        columns = {"target_date": "Дата", "city_id": "Город", "store_id": "Магазин",
                   "product_id": "Товар", "oos_today": "Факт часов дефицита", "probability": "Риск",
                   "onset_slot": "Закончится около", "expected_hours": "Часов без товара",
                   "lost_demand": "Потери спроса", "demand_forecast": "Прогноз спроса"}
        buffer = io.StringIO()
        writer = csv.writer(buffer, delimiter=";")
        writer.writerow(columns.values())
        for x in ordered(f.apply(dated_predictions(r, horizon, threshold)), sort, descending):
            writer.writerow([
                cfg.cycle_label(x[k]) if k == "onset_slot"
                else f"{x[k]:.4f}".replace(".", ",") if isinstance(x[k], float) else x[k]
                for k in columns])
        target = r["target_date"] if horizon is None else analytics_date(r, horizon)
        name = f"stockout_{target}.csv"
        return Response("\ufeff" + buffer.getvalue(), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/pairs/{store}/{product}")
    def pair(r: Report, store: int, product: int,
             days: Annotated[int, Query(ge=7, le=180)] = 42,
             horizon: Horizon = None, threshold: Threshold = None):
        row = next((x for x in dated_predictions(r, horizon, threshold)
                    if x["store_id"] == store and x["product_id"] == product), None)
        if row is None:
            raise HTTPException(404, "Для этой пары нет прогноза")
        history_report = r if horizon is None else {**r, "asof": analytics_date(r, horizon)}
        return {"prediction": row, "history": history(history_report, store, product, days)}

    @app.get("/groups/{kind}/{entity}")
    def group_detail(r: Report, kind: Literal["stores", "products"], entity: int,
                     city: int | None = None, category: int | None = None,
                     days: Annotated[int, Query(ge=7, le=180)] = 42,
                     horizon: Horizon = None, threshold: Threshold = None):
        key = "store_id" if kind == "stores" else "product_id"
        other = "product_id" if kind == "stores" else "store_id"
        rows = [x for x in dated_predictions(r, horizon, threshold)
                if x[key] == entity and (city is None or x["city_id"] == city)
                and (category is None or x["first_category_id"] == category)]
        if not rows:
            raise HTTPException(404, "Для этой группы нет прогноза")
        asof = r["asof"] if horizon is None else analytics_date(r, horizon)
        return {"run_id": r["run_id"], "target_date": rows[0]["target_date"],
                "rows": rows, "history": group_history(r, key, entity, other,
                                                       sorted({x[other] for x in rows}), asof, days)}

    @app.get("/stores")
    def stores(r: Report, city: int | None = None, horizon: Horizon = None, threshold: Threshold = None):
        rows = dated_predictions(r, horizon, threshold)
        return grouped([x for x in rows if city is None or x["city_id"] == city], "store_id")

    @app.get("/products")
    def products(r: Report, category: int | None = None, horizon: Horizon = None, threshold: Threshold = None):
        rows = dated_predictions(r, horizon, threshold)
        return grouped([x for x in rows if category is None
                        or x["first_category_id"] == category], "product_id")

    return app


def _history_path(report: dict):
    if report.get("history_artifact") == "history_daily":
        return cfg.ART / report["run_id"] / "history_daily" / "**" / "*.parquet"
    return cfg.PROCESSED / "daily" / "**" / "*.parquet"


def history(report: dict, store: int, product: int, days: int) -> list[dict]:
    if report["warehouse"] and not report.get("history_artifact"):
        with storage.clickhouse() as c:
            rows = c.query(
                "SELECT dt, sales, oos_hours, activity FROM daily WHERE store_id={s:UInt32} "
                "AND product_id={p:UInt32} AND dt<={d:Date} ORDER BY dt DESC LIMIT {n:UInt32}",
                parameters={"s": store, "p": product, "d": report["asof"], "n": days}).result_rows
    else:
        from datetime import date

        import polars as pl
        rows = (pl.scan_parquet(_history_path(report), hive_partitioning=True)
                .filter((pl.col("store_id") == store) & (pl.col("product_id") == product)
                        & (pl.col("dt") <= date.fromisoformat(report["asof"])))
                .sort("dt", descending=True).head(days)
                .select("dt", "sales", "oos_hours", "activity").collect(engine="streaming").rows())
    return [{"date": str(d), "sales": round(float(s), 4), "oos_hours": int(o), "activity": int(a)}
            for d, s, o, a in reversed(rows)]


def group_history(report: dict, key: str, entity: int, other: str,
                  ids: list[int], asof: str, days: int) -> list[dict]:
    """Observed history for exactly the selected forecast cohort."""
    if report["warehouse"] and not report.get("history_artifact"):
        with storage.clickhouse() as c:
            rows = c.query(
                f"SELECT dt, sum(sales), sum(oos_hours), sum(activity), count() FROM daily "
                f"WHERE {key}={{entity:UInt32}} AND {other} IN {{ids:Array(UInt32)}} "
                "AND dt<={d:Date} GROUP BY dt ORDER BY dt DESC LIMIT {n:UInt32}",
                parameters={"entity": entity, "ids": ids, "d": asof, "n": days}).result_rows
    else:
        import polars as pl
        rows = (pl.scan_parquet(_history_path(report), hive_partitioning=True)
                .filter((pl.col(key) == entity) & pl.col(other).is_in(ids)
                        & (pl.col("dt") <= date.fromisoformat(asof)))
                .group_by("dt").agg(pl.col("sales").sum(), pl.col("oos_hours").sum(),
                                    pl.col("activity").sum(), pl.len().alias("positions"))
                .sort("dt", descending=True).head(days)
                .select("dt", "sales", "oos_hours", "activity", "positions").collect(engine="streaming").rows())
    return [{"date": str(d), "sales": round(float(s), 4), "oos_hours": int(o),
             "activity": int(a), "positions": int(n)} for d, s, o, a, n in reversed(rows)]
