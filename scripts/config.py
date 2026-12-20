"""Единая конфигурация проекта. Все параметры читаются из переменных окружения."""
from __future__ import annotations

import os
from pathlib import Path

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
SCHEMA_VERSION = 2

# ── Сутки и цикл пополнения ─────────────────────────────────────────────────
OPEN_HOUR, CLOSE_HOUR = 6, 22          # часы торговли [6, 22)
REPLENISH_HOUR = 6                     # плановая поставка
OPEN_HOURS = list(range(OPEN_HOUR, CLOSE_HOUR))
CYCLE_HOURS = [(REPLENISH_HOUR + i) % 24 for i in range(24)]  # 6…23, 0…5
# cycle: от поставки в 6:00 до следующей поставки в 6:00.
# open:  только часы торговли 6:00–22:00.
TARGET_WINDOW = os.getenv("TARGET_WINDOW", "cycle").strip().lower()
if TARGET_WINDOW not in ("cycle", "open"):
    raise ValueError("TARGET_WINDOW должен быть cycle или open")
ONSET_SLOTS = 24 if TARGET_WINDOW == "cycle" else len(OPEN_HOURS)

# ── Обучение ────────────────────────────────────────────────────────────────
SEED = 42
INCLUDE_RANDOM_FOREST = os.getenv("INCLUDE_RANDOM_FOREST", "0").lower() in {"1", "true", "yes"}
COST_FP = float(os.getenv("COST_FP", "1"))
COST_FN = float(os.getenv("COST_FN", "5"))
TRAIN_CAP = int(os.getenv("TRAIN_CAP", "1000000"))
EVAL_CAP = int(os.getenv("EVAL_CAP", "400000"))
THREADS = int(os.getenv("ML_THREADS", "6"))
ITERATIONS = int(os.getenv("ML_ITERATIONS", "350"))
HOLDOUT_DAYS = int(os.getenv("HOLDOUT_DAYS", "28"))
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
    "oos_close_today": "Пусто к закрытию",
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
    """Слот цикла 0…23 → час на часах: 0 = 06:00, 18 = 00:00."""
    return f"{(REPLENISH_HOUR + int(slot)) % 24:02d}:00"
