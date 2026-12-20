-- Fresh Stockout Radar · FreshRetailNet-LT.
-- Отдельная база: таблицы версии 50K в базе radar остаются нетронутыми.
CREATE DATABASE IF NOT EXISTS radar_lt ENGINE = Atomic;

-- Почасовые факты, около 190 млн строк.
CREATE TABLE IF NOT EXISTS radar_lt.hourly (
    dt Date CODEC(Delta, ZSTD),
    city_id UInt16,
    store_id UInt32,
    product_id UInt32,
    first_category_id UInt16,
    hour UInt8,
    sales Float32 CODEC(ZSTD),
    oos UInt8
) ENGINE = MergeTree
PARTITION BY toYYYYMM(dt)
ORDER BY (store_id, product_id, dt, hour);

CREATE TABLE IF NOT EXISTS radar_lt.hourly_stage AS radar_lt.hourly;

-- Дневная витрина для истории в карточке товара, около 7,9 млн строк.
CREATE TABLE IF NOT EXISTS radar_lt.daily (
    dt Date CODEC(Delta, ZSTD),
    city_id UInt16,
    store_id UInt32,
    product_id UInt32,
    first_category_id UInt16,
    sales Float32 CODEC(ZSTD),
    oos_hours UInt8,
    discount Float32,
    activity UInt8
) ENGINE = MergeTree
PARTITION BY toYYYYMM(dt)
ORDER BY (store_id, product_id, dt);

CREATE TABLE IF NOT EXISTS radar_lt.daily_stage AS radar_lt.daily;

CREATE TABLE IF NOT EXISTS radar_lt.predictions (
    run_id String,
    target_date Date,
    city_id UInt16,
    store_id UInt32,
    product_id UInt32,
    first_category_id UInt16,
    probability Float32,
    alert UInt8,
    onset_slot UInt8,
    onset_dist Array(Float32),
    expected_hours Float32,
    lost_demand Float32,
    demand_forecast Float32,
    profile Array(Float32),
    sales_today Float32,
    oos_today UInt8,
    oos_rate28 Float32,
    history_days UInt8,
    factors Array(String),
    factor_values Array(Float32),
    created_at DateTime DEFAULT now()
) ENGINE = MergeTree
ORDER BY (run_id, store_id, product_id);
