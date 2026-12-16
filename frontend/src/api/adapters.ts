/** Map raw API payloads to the UI domain model (camelCase, derived fields). */
import type { PredictionRow, Report } from './schemas';

export interface RiskItem {
  id: string;
  targetDate: string;
  cityId: number;
  storeId: number;
  productId: number;
  categoryId: number;
  prob: number;
  expectedHours: number;
  conditionalHours: number;
  lostDemand: number;
  demandForecast: number;
  /** Expected hourly demand profile for hours 06..21 (normalized units). */
  profile: number[];
  salesToday: number | null;
  oosToday: number | null;
  historyDays: number | null;
}

export function toRiskItem(r: PredictionRow): RiskItem {
  return {
    id: `${r.store_id}-${r.product_id}`,
    targetDate: r.target_date,
    cityId: r.city_id,
    storeId: r.store_id,
    productId: r.product_id,
    categoryId: r.first_category_id,
    prob: r.probability,
    expectedHours: r.expected_hours,
    conditionalHours: r.conditional_hours,
    lostDemand: r.lost_demand,
    demandForecast: r.demand_forecast,
    profile: r.profile ?? [],
    salesToday: r.sales_today ?? null,
    oosToday: r.oos_today ?? null,
    historyDays: r.history_days ?? null,
  };
}

export interface Kpis {
  stores: number;
  products: number;
  pairs: number;
  alerts: number;
  expectedHours: number;
  lostDemand: number;
  meanRisk: number;
  pStar: number;
  modelVersion: string;
  dataDate: string;
  targetDate: string;
}

export function toKpis(r: Report): Kpis {
  return {
    stores: r.summary.stores,
    products: r.summary.products,
    pairs: r.summary.pairs,
    alerts: r.summary.alerts,
    expectedHours: r.summary.expected_hours,
    lostDemand: r.summary.lost_demand,
    meanRisk: r.summary.mean_risk,
    pStar: r.cost.threshold,
    modelVersion: modelVersion(r),
    dataDate: r.asof,
    targetDate: r.target_date,
  };
}

export function modelVersion(r: Report): string {
  return `${r.model.name} · ${r.run_id.slice(0, 8)}`;
}

/** Holdout metric with a nice label. PR-AUC = average_precision (sklearn). */
export const METRIC_LABELS: Record<string, { label: string; hint: string; better: 'high' | 'low' }> = {
  average_precision: {
    label: 'PR-AUC',
    hint: 'Average precision on the time-based test split',
    better: 'high',
  },
  roc_auc: { label: 'ROC-AUC', hint: 'Ranking quality', better: 'high' },
  brier_score: { label: 'Brier', hint: 'Mean squared error of probabilities', better: 'low' },
  ece: { label: 'ECE', hint: 'Expected calibration error', better: 'low' },
  precision: { label: 'Precision @P*', hint: 'Share of alerts that were real stockouts', better: 'high' },
  recall: { label: 'Recall @P*', hint: 'Share of stockouts that were alerted', better: 'high' },
  f2: { label: 'F2 @P*', hint: 'Recall-weighted F score', better: 'high' },
  cost_per_1000: { label: 'Cost / 1000', hint: 'FP·cost + FN·cost per 1000 pairs', better: 'low' },
};
