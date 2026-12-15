# Data contracts

## Raw daily input
Unique key `(store_id, product_id, dt)`; IDs nonnegative, dt ISO date, `hours_sale` array of 24 nonnegative finite values, `hours_stock_status` array of 24 flags (0 available, 1 out of stock). Sum status indices 6–21 must equal `stock_hour6_22_cnt`. For malformed rows pipeline fails rather than silently changing labels. Official train/eval parquet names set `source_split`; new data may supply the explicit column. No inventory quantity or prices available.

## Feature records
Key `(store_id,product_id,dt)`, dt as-of date, target_date=dt+1, `target_hours`, `target_status`, `target_hour_sales`, `target_sales`, `target_split` only for exact next date if present. `scripts/config.py::FEATURES` is model feature allowlist. All features reference only data through dt. `profile` length 16, positions 0–15 correspond 06:00–21:00. Missing lag is null, fallback profile is zero if no available demand history. Spark calendar range windows handle gaps.

## Forecast records
Run ID + target_date + pair key. `probability` in [0,1]; `conditional_hours` clipped [1,16]; `expected_hours=probability*conditional_hours`; `demand_forecast=sum(profile)`; `lost_demand=expected_hours*mean(profile)` in normalized sales units. Forecast universe is every pair observed on the as-of date, capped by explicit failure if >250k (not silently sampled). Alerts are what-if based on constant FP/FN costs; no replenishment order is issued.

## Report publishing
Report JSON schema_version=1: source, asof, target_date, run_id, summary, split counts/dates, calibrated and raw classification, baseline, calibration/test sweep, regression, demand evaluation, drift, trend, TreeSHAP, actual timings. Published only after immutable forecast rows are written. Local demo uses versioned predictions JSON. Warehouse mode uses run ID to select ClickHouse rows. Full hourly rebuild is atomically exchanged separately, before model publication; in case of subsequent failure, old prediction run remains readable, but historical facts may reflect the newer input (not a transactional snapshot spanning both tables).
