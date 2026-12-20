"""Синтетические данные в схеме FreshRetailNet-LT для тестов и демо-режима.

Симуляция: поставка в 6:00, почасовой спрос, полка пустеет до следующей поставки.
Числа не описывают реальные магазины.
"""
from __future__ import annotations

import numpy as np

from .config import PROCESSED, SEED

SHAPE = np.array([0.05, 0.02, 0.01, 0.01, 0.02, 0.1, 0.5, 0.8, 1.2, 1.5, 1.5, 1.3, 0.9, 0.7,
                  0.7, 1.0, 1.4, 1.8, 1.7, 1.2, 0.8, 0.5, 0.2, 0.1])


def generate(stores: int = 24, products: int = 20, days: int = 278):
    """Возвращает pandas.DataFrame. Часть рядов короткая, как в настоящем датасете."""
    import pandas as pd

    rng = np.random.default_rng(SEED)
    dates = pd.date_range("2024-10-07", periods=days)
    city_weather = 12 + 10 * np.sin(2 * np.pi * (dates.dayofyear.to_numpy() - 110) / 365)
    store_scale = rng.lognormal(0, 0.35, stores)
    store_skill = rng.normal(0, 0.12, stores)       # насколько точно заказывает магазин
    product_scale = rng.lognormal(-0.4, 0.5, products)
    product_risk = rng.normal(0, 0.14, products)
    shape = SHAPE / SHAPE.sum()
    frames = []
    for store in range(stores):
        for product in range(products):
            start = 0 if rng.random() < 0.65 else int(rng.integers(0, days - 60))
            n = days - start
            day = dates[start:]
            weekend = (day.dayofweek >= 5).astype(float)
            promo = rng.random(n) < 0.15
            level = store_scale[store] * product_scale[product] * 60
            drift = np.cumsum(rng.normal(0, 0.03, n))
            mean = level * (1 + 0.3 * weekend) * (1 + 0.4 * promo) * np.exp(drift - drift.mean())
            demand = rng.poisson(mean[:, None] * shape) / 60.0
            # Заказ по вчерашнему уровню, без учёта акций и выходных.
            plan = np.r_[mean[0], mean[:-1]] / 60
            supply = plan * np.exp(0.17 + store_skill[store] + product_risk[product]
                                   + rng.normal(0, 0.18, n))
            # Цикл 6:00 → 6:00, затем обратно к календарным суткам.
            cycle = np.concatenate([demand[:, 6:], np.vstack([demand[1:, :6], demand[-1:, :6]])], 1)
            before = np.cumsum(cycle, 1) - cycle
            empty = before >= supply[:, None]
            sold = np.where(empty, 0, np.minimum(cycle, np.maximum(supply[:, None] - before, 0)))
            status = np.zeros((n, 24), int)
            sales = np.zeros((n, 24))
            status[:, 6:], sales[:, 6:] = empty[:, :18], sold[:, :18]
            status[1:, :6], sales[1:, :6] = empty[:-1, 18:], sold[:-1, 18:]
            sales = np.round(sales, 3)
            frames.append(pd.DataFrame({
                "city_id": store % 6, "store_id": store, "management_group_id": product % 3,
                "first_category_id": product % 5, "second_category_id": product % 10,
                "third_category_id": product, "product_id": 100 + product,
                "dt": day.strftime("%Y-%m-%d"), "sale_amount": sales.sum(1),
                "hours_sale": list(sales), "stock_hour6_22_cnt": status[:, 6:22].sum(1),
                "hours_stock_status": list(status), "discount": np.where(promo, 0.85, 1.0),
                "holiday_flag": 0, "activity_flag": promo.astype(int),
                "precpt": rng.exponential(1.5, n), "avg_humidity": rng.normal(70, 8, n),
                "avg_temperature": city_weather[start:] + rng.normal(0, 2, n),
                "avg_wind_level": rng.gamma(2, 1, n),
                "source_split": np.where(np.arange(n) < n - 7, "train", "eval"),
            }))
    return pd.concat(frames, ignore_index=True)


def write(**kwargs) -> int:
    PROCESSED.mkdir(parents=True, exist_ok=True)
    data = generate(**kwargs)
    data.to_parquet(PROCESSED / "synthetic.parquet", index=False, coerce_timestamps="us")
    return len(data)
