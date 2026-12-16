/**
 * Zod schemas that mirror the CURRENT backend (scripts/api.py, scripts/model.py).
 * Endpoints: GET /health, GET /report, GET /predictions, GET /history.
 * Unknown extra fields are allowed (passthrough) so backend additions never break the UI.
 */
import { z } from 'zod';

const num = z.number();
const nnum = z.number().nullable().optional();

export const healthSchema = z
  .object({ status: z.string(), report_available: z.boolean().optional() })
  .passthrough();

const metricsSchema = z.record(z.string(), z.number().nullable());
const point = z.object({ x: num, y: num });

export const classificationSchema = z
  .object({
    metrics: metricsSchema,
    confusion: z.object({ tn: num, fp: num, fn: num, tp: num }).optional(),
    calibration: z.array(z.object({ bin: num, prob: num, actual: num, n: num })).default([]),
    roc: z.array(point).default([]),
    pr: z.array(point).default([]),
    prevalence: nnum,
    threshold: nnum,
  })
  .passthrough();

export const trendPointSchema = z
  .object({
    date: z.string(),
    n: num,
    actual: num,
    predicted: num,
    actual_hours: nnum,
    expected_hours: nnum,
    estimated_lost_demand: nnum,
    observed_sales: nnum,
  })
  .passthrough();

/** drift rows: { date, <feature>: psi|null, ... } */
export const driftPointSchema = z.object({ date: z.string() }).passthrough();

export const reportSchema = z
  .object({
    schema_version: num.optional(),
    run_id: z.string(),
    source: z.string(),
    created_at: z.string(),
    asof: z.string(),
    target_date: z.string(),
    summary: z
      .object({
        pairs: num,
        stores: num,
        products: num,
        alerts: num,
        expected_hours: num,
        lost_demand: num,
        demand: num,
        mean_risk: num,
      })
      .passthrough(),
    cost: z.object({ fp: num, fn: num, threshold: num }),
    classification: classificationSchema,
    baseline: classificationSchema.optional(),
    uncalibrated: classificationSchema.optional(),
    trend: z.array(trendPointSchema).default([]),
    drift: z.array(driftPointSchema).default([]),
    shap: z.array(z.object({ feature: z.string(), value: num })).default([]),
    timings: z.record(z.string(), num).default({}),
    model: z.object({ name: z.string(), iterations: num.optional() }).passthrough(),
    categories: z.array(num).default([]),
    cities: z.array(num).default([]),
    warehouse: z.boolean(),
    splits: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export const predictionRowSchema = z
  .object({
    target_date: z.string(),
    city_id: num,
    store_id: num,
    product_id: num,
    first_category_id: num,
    probability: num,
    expected_hours: num,
    conditional_hours: num,
    lost_demand: num,
    demand_forecast: num,
    profile: z.array(num).default([]),
    sales_today: nnum,
    oos_today: nnum,
    history_days: nnum,
  })
  .passthrough();

export const predictionsSchema = z.object({
  total: num,
  rows: z.array(predictionRowSchema),
  run_id: z.string(),
  source: z.string(),
});

export const historySchema = z.object({
  rows: z.array(z.object({ dt: z.string(), observed_sales: num, stockout_hours: num }).passthrough()),
  available: z.boolean(),
});

export type Health = z.infer<typeof healthSchema>;
export type Report = z.infer<typeof reportSchema>;
export type Classification = z.infer<typeof classificationSchema>;
export type PredictionRow = z.infer<typeof predictionRowSchema>;
export type PredictionsResponse = z.infer<typeof predictionsSchema>;
export type HistoryResponse = z.infer<typeof historySchema>;

/** Sort keys accepted by /predictions (always DESC on the backend). */
export const SORT_KEYS = ['lost_demand', 'probability', 'expected_hours', 'demand_forecast'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
