CREATE DATABASE IF NOT EXISTS radar ENGINE = Atomic;
CREATE TABLE IF NOT EXISTS radar.hourly (
 dt Date, city_id UInt16, store_id UInt32, product_id UInt32, first_category_id UInt16, second_category_id UInt16, third_category_id UInt16, management_group_id UInt16, hour UInt8, sales Float64, oos UInt8
) ENGINE=MergeTree PARTITION BY toYYYYMM(dt) ORDER BY (store_id,product_id,dt,hour);
CREATE TABLE IF NOT EXISTS radar.hourly_stage AS radar.hourly ENGINE=MergeTree PARTITION BY toYYYYMM(dt) ORDER BY (store_id,product_id,dt,hour);
CREATE TABLE IF NOT EXISTS radar.predictions (
 run_id String, target_date Date, city_id UInt16, store_id UInt32, product_id UInt32, first_category_id UInt16, probability Float64, expected_hours Float64, conditional_hours Float64, lost_demand Float64, demand_forecast Float64, profile Array(Float64), sales_today Float64, oos_today Float64, history_days UInt16
) ENGINE=MergeTree ORDER BY (run_id,store_id,product_id);
CREATE VIEW IF NOT EXISTS radar.daily_stockouts AS SELECT dt,store_id,product_id, sumIf(sales,hour>=6 AND hour<22) AS observed_sales, sumIf(oos,hour>=6 AND hour<22) AS stockout_hours FROM radar.hourly GROUP BY dt,store_id,product_id;
