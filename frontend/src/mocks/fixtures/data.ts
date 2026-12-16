/**
 * Plausible demo data shaped exactly like the current FastAPI responses.
 * Sizes follow FreshRetailNet-50K: 898 stores, 18 cities, 865 products, hours 06–21.
 * Values are synthetic — the UI shows a "Demo data" badge in this mode.
 */
import type { PredictionRow, Report } from '@/api/schemas';
import { hash, mulberry32, skewed } from './random';

export const N_CITIES = 18;
export const N_STORES = 898;
export const N_PRODUCTS = 865;
export const N_CATEGORIES = 9;
const PAIRS_PER_STORE = 8;

export const ASOF = '2024-06-30';
export const TARGET = '2024-07-01';
export const RUN_ID = '7f3c9a12b4e64d0b9a51c2e8f0d4a6b1';
const COST = { fp: 1, fn: 5, threshold: 1 / 6 };

const productCategory = (p: number) => hash(p, 11) % N_CATEGORIES;
const storeCity = (s: number) => hash(s, 3) % N_CITIES;

function hourlyProfile(r: () => number, scale: number): number[] {
  // Morning and evening peaks typical for fresh retail.
  return Array.from({ length: 16 }, (_, i) => {
    const h = 6 + i;
    const shape = 0.35 + 0.9 * Math.exp(-((h - 10) ** 2) / 6) + 1.1 * Math.exp(-((h - 18.5) ** 2) / 5);
    return +(scale * shape * (0.8 + 0.4 * r())).toFixed(4);
  });
}

let cache: PredictionRow[] | null = null;

export function predictionRows(): PredictionRow[] {
  if (cache) return cache;
  const rows: PredictionRow[] = [];
  const seen = new Set<string>();
  for (let s = 0; s < N_STORES; s++) {
    const rs = mulberry32(hash(s, 99));
    const city = storeCity(s);
    const storeRisk = 0.55 + 0.6 * rs(); // some stores are chronically worse
    for (let k = 0; k < PAIRS_PER_STORE; k++) {
      const p = Math.floor(rs() * N_PRODUCTS);
      const key = `${s}-${p}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const r = mulberry32(hash(s, p, 7));
      const probability = 0.985 * (1 - Math.exp(-1.7 * skewed(r, 2.6) * storeRisk));
      const conditional = 1 + 15 * skewed(r, 1.6);
      const scale = 0.04 + 0.3 * skewed(r, 1.8);
      const profile = hourlyProfile(r, scale);
      const mean = profile.reduce((a, b) => a + b, 0) / profile.length;
      const expected = probability * conditional;
      rows.push({
        target_date: TARGET,
        city_id: city,
        store_id: s,
        product_id: p,
        first_category_id: productCategory(p),
        probability: +probability.toFixed(5),
        expected_hours: +expected.toFixed(4),
        conditional_hours: +conditional.toFixed(4),
        lost_demand: +(expected * mean).toFixed(5),
        demand_forecast: +profile.reduce((a, b) => a + b, 0).toFixed(4),
        profile,
        sales_today: +(mean * 16 * (0.7 + 0.6 * r())).toFixed(4),
        oos_today: Math.round(16 * skewed(r, 2.4) * (probability > 0.3 ? 1.6 : 0.6)) % 17,
        history_days: 60 + Math.floor(r() * 30),
      });
    }
  }
  cache = rows;
  return rows;
}

function dates(end: string, n: number): string[] {
  const e = new Date(`${end}T00:00:00Z`).getTime();
  return Array.from({ length: n }, (_, i) => new Date(e - (n - 1 - i) * 86400000).toISOString().slice(0, 10));
}

const FEATURES = [
  'oos_mean7',
  'available_rate7',
  'oos_today',
  'store_oos_today',
  'product_oos_today',
  'sales_mean7',
  'profile_peak',
  'oos_lag7',
  'sales_today',
  'oos_mean14',
  'discount_today',
  'store_id',
  'product_id',
  'next_dow',
  'temp_today',
  'profile_mean',
  'holiday_today',
  'rain_today',
  'activity_today',
  'city_id',
];

export function buildReport(): Report {
  const rows = predictionRows();
  const r = mulberry32(42);
  const stores = new Set(rows.map((x) => x.store_id)).size;
  const products = new Set(rows.map((x) => x.product_id)).size;
  const sum = (f: (x: PredictionRow) => number) => rows.reduce((a, x) => a + f(x), 0);
  const testDates = dates('2024-06-29', 14);

  const calibration = Array.from({ length: 10 }, (_, bin) => {
    const prob = (bin + 0.5) / 10;
    return {
      bin,
      prob,
      actual: Math.min(1, Math.max(0, prob + (r() - 0.5) * 0.06)),
      n: Math.round(40000 / (1 + bin)),
    };
  });
  const roc = Array.from({ length: 60 }, (_, i) => {
    const x = i / 59;
    return { x, y: Math.min(1, Math.pow(x, 0.28)) };
  });
  const pr = Array.from({ length: 60 }, (_, i) => {
    const x = i / 59;
    return { x, y: Math.max(0.31, 0.97 - 0.66 * Math.pow(x, 2.2)) };
  });
  const metrics = (k: number) => ({
    average_precision: 0.742 * k,
    roc_auc: 0.871 * k,
    brier_score: 0.138 / k,
    ece: 0.014 / k,
    precision: 0.583 * k,
    recall: 0.861 * k,
    f1: 0.695 * k,
    f2: 0.786 * k,
    specificity: 0.71 * k,
    accuracy: 0.761 * k,
    mcc: 0.52 * k,
    log_loss: 0.421 / k,
    cost_per_1000: 512 / k,
    balanced_accuracy: 0.785 * k,
    lr_plus: 2.96,
    lr_minus: 0.2,
    kappa: 0.5 * k,
    n_scored: 350000,
  });
  const cls = (k: number) => ({
    metrics: metrics(k),
    confusion: { tn: 152000, fp: 62000, fn: 14000, tp: 122000 },
    calibration,
    roc,
    pr,
    prevalence: 0.312,
    threshold: COST.threshold,
  });

  return {
    schema_version: 1,
    run_id: RUN_ID,
    source: 'demo',
    created_at: '2024-07-01T03:12:44.512000+00:00',
    asof: ASOF,
    target_date: TARGET,
    summary: {
      pairs: rows.length,
      stores,
      products,
      alerts: rows.filter((x) => x.probability >= COST.threshold).length,
      expected_hours: sum((x) => x.expected_hours),
      lost_demand: sum((x) => x.lost_demand),
      demand: sum((x) => x.demand_forecast),
      mean_risk: sum((x) => x.probability) / rows.length,
    },
    cost: COST,
    classification: cls(1),
    baseline: cls(0.86),
    trend: testDates.map((date, i) => {
      const actual = 0.29 + 0.05 * Math.sin(i / 2) + (r() - 0.5) * 0.02;
      return {
        date,
        n: 25000,
        actual,
        predicted: actual + (r() - 0.5) * 0.025,
        actual_hours: 1.9 + (r() - 0.5) * 0.4,
        expected_hours: 1.95 + (r() - 0.5) * 0.3,
        estimated_lost_demand: 410 + r() * 90,
        observed_sales: 5200 + r() * 600,
      };
    }),
    drift: [...testDates, TARGET].map((date, i) => ({
      date,
      sales_today: 0.02 + r() * 0.03 + (i > 11 ? 0.06 : 0),
      oos_today: 0.03 + r() * 0.04,
      available_rate7: 0.01 + r() * 0.02,
      profile_mean: 0.01 + r() * 0.015,
      sales_mean7: 0.04 + r() * 0.05 + (i > 12 ? 0.17 : 0),
    })),
    shap: FEATURES.map((feature, i) => ({
      feature,
      value: +(0.62 * Math.exp(-i / 4.2) + 0.01 * r()).toFixed(4),
    })),
    timings: {
      'CatBoost classification': 142.6,
      'CatBoost conditional duration': 61.3,
      'Platt calibration': 2.1,
      'Holdout evaluation & drift': 18.4,
      'TreeSHAP (raw log-odds)': 9.7,
      'Next-day inference': 7.9,
      'ClickHouse forecast publication': 4.2,
    },
    model: { name: 'CatBoost + Platt', iterations: 220, threads: 4, shap_sample: 750, prior: 0.31 },
    categories: Array.from({ length: N_CATEGORIES }, (_, i) => i),
    cities: Array.from({ length: N_CITIES }, (_, i) => i),
    warehouse: true,
    splits: {},
  };
}

export function historyRows(store: number, product: number, days: number) {
  const r = mulberry32(hash(store, product, 5));
  const base = 1 + r() * 4;
  const oosRate = r();
  return dates(ASOF, days).map((dt, i) => {
    const dow = new Date(`${dt}T00:00:00Z`).getUTCDay();
    const weekend = dow === 0 || dow === 6 ? 1.25 : 1;
    const stockout = r() < 0.25 + 0.5 * oosRate ? Math.round(1 + r() * 10 * oosRate) : 0;
    const sales = Math.max(
      0,
      base * weekend * (0.8 + 0.4 * r()) * (1 - stockout / 20) + Math.sin(i / 3) * 0.2,
    );
    return { dt, observed_sales: +sales.toFixed(3), stockout_hours: stockout };
  });
}
