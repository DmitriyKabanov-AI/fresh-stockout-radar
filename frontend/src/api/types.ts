export interface ModelMetrics {
  tn: number; fp: number; fn: number; tp: number;
  cost_per_1000: number;
  sensitivity: number | null;
  precision: number | null;
  specificity: number | null;
  npv: number | null;
  accuracy: number;
  f1: number;
  f05: number;
  f2: number;
  f05_neg: number;
  f2_neg: number;
  mcc: number;
  roc_auc: number | null;
  average_precision: number | null;
  brier_score: number;
  brier_skill_score: number | null;
  log_loss: number;
  ece: number;
  alert_share: number;
  n: number;
  // Available on expanded runs; old reports are derived from confusion counts.
  balanced_accuracy?: number | null;
  fpr?: number | null;
  fnr?: number | null;
  fdr?: number | null;
  forate?: number | null;
  f1_neg?: number | null;
  macro_f1?: number | null;
  gmean?: number | null;
  kappa?: number | null;
  youden_j?: number | null;
  prevalence?: number | null;
}

export interface ModelRow {
  key: string;
  name: string;
  kind: 'model' | 'baseline';
  champion: boolean;
  cost_delta: number | null;
  metrics: ModelMetrics;
  forecast_metrics?: ModelMetrics;
  /** New runs include the ten ML Test regressions and ten daily forecast scores. */
  numeric?: Partial<Record<`forecast_${string}` | `duration_${string}` | `onset_${string}` | `demand_${string}`, number | null>>;
  validation: ModelMetrics;
  curves: {
    roc: [number, number][];
    pr: [number, number][];
    calibration: { prob: number; actual: number; n: number }[];
  } | null;
  train_seconds: number | null;
  size_bytes: number | null;
  inference_ms_per_1000?: number | null;
}

export interface Stage {
  stage: string;
  kind: 'spark' | 'ml' | 'storage';
  expression: string;
  inputs: string;
  output: string;
  rows: number | null;
  seconds: number;
}

export interface Split {
  start: string;
  end: string;
  rows: number;
  rows_available: number;
  prevalence: number;
}

export interface ErrorScore { mae: number; rmse: number; bias: number; wape: number | null; n: number }
export interface OnsetScore { mae: number; within_1h: number; n: number; label?: string }

export interface HoldoutDay {
  date: string; horizon: number; forecasts: number; n: number; expected: number;
  matched_expected: number | null; actual: number | null; alerts: number;
  accuracy: number | null; cost_per_1000: number | null; tp: number; fp: number; fn: number; tn: number;
}
export interface Holdout {
  origin: string; first: string; last: string; latest_observed: string; evaluation_through?: string;
  days: number; method: string; planned: number; evaluated: number; pairs_at_origin: number;
  refit?: { champion: string; train: Split; calibration: Split };
  calibration_parts: { fit: Split; selection: Split };
  daily_by_model: Record<string, HoldoutDay[]>;
}
export interface Comparison {
  evaluated?: number; actual?: number | null; matched_expected?: number | null;
  correct?: number; tp?: number; fp?: number; fn?: number; tn?: number;
}
export interface Report {
  holdout?: Holdout;
  run_id: string;
  source: 'real' | 'demo';
  dataset: string;
  created_at: string;
  asof: string;
  target_date: string;
  target_window: 'cycle' | 'open';
  cost: { fp: number; fn: number; threshold: number };
  summary: {
    pairs: number; stores: number; products: number; cities: number; alerts: number;
    expected_stockouts: number; expected_hours: number; lost_demand: number; demand: number;
  };
  day_curve: { slot: number; label: string; pairs: number }[];
  splits: Record<'train' | 'calibration' | 'test', Split> & { validation?: Split };
  models: ModelRow[];
  champion: string;
  threshold_sweep: { threshold: number; tn: number; fp: number; fn: number; tp: number }[];
  onset: { model: OnsetScore; baseline: OnsetScore };
  duration: { model: ErrorScore; baseline: ErrorScore };
  demand: ErrorScore;
  backtest: {
    train_end: string; start: string; end: string; n: number; prevalence: number;
    roc_auc: number; average_precision: number; brier_score: number;
  }[];
  trend: { date: string; n: number; actual: number; predicted: number; cost_per_1000: number }[];
  drift: ({ date: string } & Record<string, number | null | string>)[];
  segments: {
    city_id: number; n: number; prevalence: number; roc_auc: number | null;
    sensitivity: number | null; precision: number | null; cost_per_1000: number;
  }[];
  importance: { feature: string; value: number }[];
  training: { iterations: number; threads: number; seed: number; features: number };
  cities: number[];
  categories: number[];
  feature_names: Record<string, string>;
  stages: Stage[];
  labels: { cities: Record<string, string>; categories: Record<string, string>; warnings: string[] };
}

export interface Cluster {
  spark_version: string; master: string; app_id: string; parallelism: number;
  shuffle_partitions: number; driver_memory: string; executor_memory: string | null;
  executor_cores: string | null;
}

export interface Eda {
  profile: {
    hour_curve: { hour: number; rate: number; sales: number | null }[];
    city_hours: { city_id: number; rates: number[] }[];
    monthly: { month: string; oos_rate: number; oos_hours: number; sales: number; pairs: number }[];
    weekday: { dow: number; oos_rate: number; sales: number }[];
    categories: { first_category_id: number; oos_rate: number; rows: number }[];
  };
  spark: {
    dataset: string; revision: string | null; hourly_rows: number; date_min: string; date_max: string;
    stores: number; products: number; cities: number; download_seconds: number | null;
    pairs_last_day: number; pairs_typical_day: number;
    prevalence: { cycle: number; open: number };
    cluster: Cluster;
    quality: {
      rows_raw: number; rows_valid: number; rows_invalid: number; rows_duplicate: number;
      stock_counter_mismatch: number;
      splits: Record<string, { rows: number; date_min: string; date_max: string; dates: number }>;
      split_audit: { eval_pairs: number; pairs_eval_not_after_train: number; calendar_overlap: boolean };
      series: {
        pairs: number; min: number; p10: number; median: number; p90: number; max: number;
        mean: number; with_gaps: number;
        histogram: { from: number; to: number | null; pairs: number }[];
      };
    };
  };
  check: {
    run_id?: string;
    rows: ({ model: string } & Record<string, number | null | string>)[];
    max_difference: number; tolerance: number; sql: string; seconds: number;
    relative_tolerance?: number;
    checked_metrics?: string[];
    forecast?: { checked_metrics: string[]; max_difference: number };
    unavailable_report_metrics?: string[];
  } | null;
}

export interface PredictionRow {
  target_date: string; city_id: number; store_id: number; product_id: number;
  first_category_id: number; probability: number; alert: number; onset_slot: number;
  expected_hours: number; lost_demand: number; demand_forecast: number;
  sales_today: number | null; oos_today: number | null; oos_rate28: number; history_days: number;
}
export interface PredictionFull extends PredictionRow {
  onset_dist: number[]; profile: number[]; factors: string[]; factor_values: number[];
}
export interface PredictionPage {
  run_id: string; total: number; alerts: number; observed_pairs?: number; observed_stockouts?: number | null; observed_hours?: number | null; lost_demand: number; rows: PredictionRow[];
}
export interface Pair {
  prediction: PredictionFull;
  history: { date: string; sales: number; oos_hours: number; activity: number }[];
}
export interface GroupDetail {
  run_id: string; target_date: string; rows: PredictionFull[];
  history: (Pair['history'][number] & {positions: number})[];
}
export interface GroupRow {
  store_id?: number; product_id?: number; city_id: number; first_category_id: number;
  pairs: number; alerts: number; observed_pairs?: number; observed_stockouts?: number | null; mean_risk: number; expected_hours: number;
  lost_demand: number; demand: number; median_onset: number | null;
}
export interface Status { downloaded: boolean; prepared: boolean; reported: boolean; job: string | null }

export interface AnalyticsParams { horizon?: number; threshold?: number }
export type AvailabilityCounts = [number, number, number, number];
export interface AvailabilityCategory {
  category_id: number; fact: AvailabilityCounts; forecast: AvailabilityCounts[];
}
export interface AvailabilityMonthDay {
  horizon: number; target_date: string; categories: AvailabilityCategory[];
  demand?: number; lost_demand?: number;
}
export interface AvailabilityMonth {
  run_id: string; days: AvailabilityMonthDay[];
}
export interface AnalyticsStore {
  store_id: number; city_id: number; category_id: number | null; pairs: number;
  observed_pairs: number; observed_stockouts: number; observed_hours: number;
  lost_demand: number; demand: number;
}
export interface AnalyticsTrend {
  date: string; observed_pairs: number; observed_stockouts: number | null;
  observed_hours: number | null; alerts: number; loss_rate: number | null;
}
export interface RecoveryHour {
  slot: number; hour: number; restored: number; previous_deficit: number; observed: number;
  mean_restored: number; probability: number | null;
}
export interface NightOnsetHour {
  slot: number; hour: number; at_risk: number; onsets: number; probability: number | null;
}
export interface RecoveryScope {
  id?: number; days: number; pair_days: number; hours: RecoveryHour[];
  mean_wait_hours: number | null; complete_episodes: number;
  night_onset?: NightOnsetHour[];
}
export interface CategoryDemandProfile {
  version: number; origin: string; start: string; unit: string; method: string;
  observations: number; validation_mae: number | null;
  categories: { id: number; observations: number; rates: number[][] }[];
}
export interface RecoveryProfile {
  version: number; run_id: string; start: string; end: string; source: string; lookback: number;
  network: RecoveryScope; categories: RecoveryScope[];
  category_demand?: CategoryDemandProfile;
}
export interface AnalyticsDashboard {
  trend: AnalyticsTrend[]; categories: AvailabilityCategory[]; stores: AnalyticsStore[];
  observed_stores: number; observed_categories: number; recovery?: RecoveryProfile | null;
}
export interface AnalyticsSnapshot {
  run_id: string; target_date: string; summary: Report['summary']; day_curve: Report['day_curve'];
  observed_pairs: number; observed_stockouts: number | null; observed_hours: number | null;
  dashboard: AnalyticsDashboard;
}

export type SortKey = 'lost_demand' | 'probability' | 'expected_hours' | 'demand_forecast' | 'onset_slot' | 'oos_today';
export interface PredictionQuery extends AnalyticsParams {
  city?: number; category?: number; store?: number; product?: number; min_risk?: number;
  alerts_only?: boolean; observed_only?: boolean; before_slot?: number; sort?: SortKey; descending?: boolean;
  limit?: number; offset?: number;
}

export type ScenarioGroup = 'category' | 'product' | 'store';
export interface ScenarioQuery {
  days: number;
  threshold: number;
  group_by: ScenarioGroup;
  city?: number;
  category?: number;
  store?: number;
  product?: number;
}
export interface ScenarioResult {
  run_id: string;
  asof: string;
  days: number;
  threshold: number;
  group_by: ScenarioGroup;
  target_date: string;
  method: 'ml' | 'weekday_scenario' | 'direct_ml';
  lookback: number;
  min_history: number;
  summary: Comparison & {
    total: number;
    pairs: number;
    expected: number;
    alerts: number;
    expected_pair_days: number;
  };
  daily: (Comparison & { date: string; expected: number; alerts: number })[];
  groups: (Comparison & {
    id: number; total: number; pairs: number; expected: number; alerts: number;
    expected_pair_days: number; mean_risk: number | null;
  })[];
}
