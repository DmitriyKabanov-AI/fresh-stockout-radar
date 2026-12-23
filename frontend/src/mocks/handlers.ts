/** Ответы API для режима mock. Фикстуры получены прогоном scripts.engine demo на синтетике. */
import { scenarioDate } from "../lib/reportDates";
import type { AnalyticsSnapshot, AnalyticsDashboard, AvailabilityMonth, AnalyticsStore, AvailabilityCategory, AvailabilityCounts, GroupRow, PredictionFull, PredictionQuery, ScenarioQuery, Report, RecoveryProfile } from '../api/types';
import { simulate } from './scenario';
import { ApiError } from '../api/client';

type DayDetails = [number, number, number, number, number | null, number | null, number[], string[], number[]];
type HistoryRow = [string, number, number, number];
const load = {
  report: async () => (await import('./fixtures/report.json')).default,
  eda: async () => (await import('./fixtures/eda.json')).default,
  recovery: async () => (await import('./fixtures/recovery.json')).default as RecoveryProfile,
  predictions: async () => (await import('./fixtures/predictions.json')).default as PredictionFull[],
  history: async () =>
    (await import('./fixtures/history.json')).default as unknown as Record<string, HistoryRow[]>,
};

function observed(rows: PredictionFull[]) {
  const values = rows.flatMap(r => r.oos_today === null ? [] : [r.oos_today]);
  return { observed_pairs: values.length,
    observed_stockouts: (values.length || !rows.length) ? values.filter(v => v > 0).length : null,
    observed_hours: (values.length || !rows.length) ? values.reduce((a,b) => a+b, 0) : null };
}

let analyticsFixture: Promise<Record<string, DayDetails[]>> | undefined;
async function datedRows(all: PredictionFull[], report: Report, params: PredictionQuery) {
  if (params.horizon === undefined) return all;
  const month = await (analyticsFixture ??= import('./fixtures/analytics.json?raw').then(m => JSON.parse(m.default)));
  if (!report.holdout || params.horizon < 1 || params.horizon > report.holdout.days) throw new ApiError(422, 'Дата вне периода прогноза');
  const target_date = scenarioDate(report.holdout.first, params.horizon);
  const t = params.threshold ?? report.cost.threshold;
  return all.map(r => {
    const [probability, onset_slot, expected_hours, lost_demand, oos_today, sales_today, onset_dist, factors, factor_values] =
      month[r.store_id + '-' + r.product_id][params.horizon! - 1];
    return { ...r, target_date, probability, alert: Number(probability >= t),
      onset_slot, expected_hours, lost_demand, oos_today, sales_today, onset_dist, factors, factor_values };
  });
}

function availabilityCategories(all: PredictionFull[], report: Report): AvailabilityCategory[] {
  const cats = new Map<number, AvailabilityCategory>();
  const zero = (): AvailabilityCounts => [0,0,0,0];
  for (const r of all) {
    const cat = cats.get(r.first_category_id) ?? { category_id: r.first_category_id, fact: zero(), forecast: report.day_curve.map(zero) };
    cats.set(r.first_category_id, cat);
    const highRisk = r.probability >= 0.5;
    cat.fact[r.oos_today === null ? 3 : r.oos_today > 0 ? 2 : highRisk ? 1 : 0]++;
    let cum = 0;
    for (let i=0; i<r.onset_dist.length; i++) {
      cum += r.onset_dist[i];
      const out = r.probability * Math.min(1, Math.max(0,cum));
      cat.forecast[i][2] += out;
      cat.forecast[i][highRisk ? 1 : 0] += 1-out;
    }
  }
  return [...cats.values()];
}

async function demoRecovery(rows:PredictionFull[],report:Report):Promise<RecoveryProfile>{
  const recovery=await load.recovery();
  const ids=[...new Set(rows.map(r=>r.first_category_id))];
  const categories=ids.map(id=>{
    const group=rows.filter(r=>r.first_category_id===id);
    const rate=Array.from({length:24},(_,h)=>group.reduce((n,r)=>n+(r.profile[h]??0),0)/group.length);
    return {id,observations:group.length,rates:Array.from({length:7},()=>rate)};
  });
  return {...recovery, category_demand:{version:1,origin:report.holdout?.origin??recovery.end,start:recovery.start,
    unit:'normalized_sales_per_position_hour',method:'demo_profile',observations:rows.length,validation_mae:null,categories}};
}

async function dashboard(all: PredictionFull[], report: Report, params: PredictionQuery): Promise<AnalyticsDashboard> {
  const cats = availabilityCategories(all, report);
  const stores = new Map<string, AnalyticsStore>();
  for (const r of all) {
    for (const category_id of [null,r.first_category_id]) {
      const key = r.store_id + ':' + category_id;
      const store = stores.get(key) ?? { store_id:r.store_id, city_id:r.city_id, category_id, pairs:0, observed_pairs:0, observed_stockouts:0, observed_hours:0, lost_demand:0,demand:0 };
      store.pairs++;
      if (r.oos_today !== null) {
        store.observed_pairs++;
        store.observed_stockouts += Number(r.oos_today>0);
        store.observed_hours += r.oos_today;
      }
      store.lost_demand += r.lost_demand; store.demand += r.demand_forecast;
      stores.set(key,store);
    }
  }
  const trend = [];
  const h = params.horizon ?? 1;
  const raw = await load.predictions();
  for(let i=Math.max(1,h-11);i<=h;i++) {
    const rows = i===h ? all : await datedRows(raw,report,{...params,horizon:i});
    const demand=rows.reduce((s,r)=>s+r.demand_forecast,0);
    trend.push({date:rows[0].target_date,...observed(rows),alerts:rows.reduce((s,r)=>s+r.alert,0),
      loss_rate:demand ? rows.reduce((s,r)=>s+r.lost_demand,0)/demand : null});
  }
  const known=all.filter(r=>r.oos_today!==null);
  return { trend, categories:cats, stores:[...stores.values()],
    observed_stores:new Set(known.map(r=>r.store_id)).size, observed_categories:new Set(known.map(r=>r.first_category_id)).size, recovery:await demoRecovery(raw,report) };
}
async function snapshot(all: PredictionFull[], report: Report, params: PredictionQuery): Promise<AnalyticsSnapshot> {
  const sum = (fn: (r: PredictionFull) => number) => all.reduce((n,r) => n + fn(r), 0);
  const curve = report.day_curve.map(p => ({...p, pairs: sum(r => r.probability *
    Math.min(1, r.onset_dist.slice(0,p.slot+1).reduce((a,b)=>a+b,0)))}));
  return { run_id: report.run_id, target_date: all[0].target_date, ...observed(all),
    dashboard: await dashboard(all,report,params), day_curve: curve, summary: { ...report.summary, pairs: all.length,
      alerts: sum(r=>r.alert), expected_stockouts: sum(r=>r.probability), expected_hours: sum(r=>r.expected_hours),
      lost_demand: sum(r=>r.lost_demand), demand: sum(r=>r.demand_forecast) }};
}

function group(rows: PredictionFull[], key: 'store_id' | 'product_id'): GroupRow[] {
  const groups = new Map<number, PredictionFull[]>();
  rows.forEach((r) => groups.set(r[key], [...(groups.get(r[key]) ?? []), r]));
  const sum = (items: PredictionFull[], f: (r: PredictionFull) => number) =>
    items.reduce((a, r) => a + f(r), 0);
  return [...groups].map(([id, items]) => {
    const slots = items.filter((r) => r.alert).map((r) => r.onset_slot).sort((a, b) => a - b);
    return {
      [key]: id, city_id: items[0].city_id, first_category_id: items[0].first_category_id,
      pairs: items.length, alerts: slots.length, ...observed(items),
      mean_risk: sum(items, (r) => r.probability) / items.length,
      expected_hours: sum(items, (r) => r.expected_hours),
      lost_demand: sum(items, (r) => r.lost_demand), demand: sum(items, (r) => r.demand_forecast),
      median_onset: slots.length ? slots[Math.floor(slots.length / 2)] : null,
    } as GroupRow;
  }).sort((a, b) => b.lost_demand - a.lost_demand);
}

export async function handle(path: string, params: PredictionQuery): Promise<unknown> {
  if (path === '/report') return load.report();
  if (path === '/eda') return load.eda();
  if (path === '/status') return { downloaded: true, prepared: true, reported: true, job: 'success' };
  const report = await load.report() as unknown as Report;
  if (path === '/analytics/availability-month') {
    const raw = await load.predictions();
    const days: AvailabilityMonth['days'] = [];
    for (let horizon = 1; horizon <= (report.holdout?.days ?? 0); horizon++) {
      const rows = await datedRows(raw, report, {horizon});
      days.push({horizon, target_date: rows[0].target_date, categories: availabilityCategories(rows, report), demand: rows.reduce((n,r)=>n+r.demand_forecast,0), lost_demand: rows.reduce((n,r)=>n+r.lost_demand,0)});
    }
    return {run_id: report.run_id, days} satisfies AvailabilityMonth;
  }
  const all = await datedRows(await load.predictions(), report, params);
  if (path === '/scenario') {
    return simulate(await load.report() as unknown as Report, all, (await import('./fixtures/month.json')).default as unknown as Record<string, [number, number | null][] >, params as ScenarioQuery);
  }
  if (path === '/analytics') return snapshot(all, report, params);
  if (path === '/stores') return group(all.filter((r) => params.city === undefined || r.city_id === params.city), 'store_id');
  if (path === '/products') {
    return group(all.filter((r) => params.category === undefined || r.first_category_id === params.category), 'product_id');
  }
  if (path.startsWith('/groups/')) {
    const [, , kind, id] = path.split('/');
    const key = kind === 'stores' ? 'store_id' : 'product_id';
    const rows = all.filter(r => r[key] === Number(id) &&
      (params.city === undefined || r.city_id === params.city) &&
      (params.category === undefined || r.first_category_id === params.category));
    if (!rows.length) throw new ApiError(404, 'Для этой группы нет прогноза');
    const history = await load.history();
    const cutoff = params.horizon === undefined ? report.asof : rows[0].target_date;
    const days = new Map<string, {date: string; sales: number; oos_hours: number; activity: number; positions: number}>();
    for (const r of rows) {
      for (const [date, sales, oos_hours, activity] of history[`${r.store_id}-${r.product_id}`] ?? []) {
        if (date > cutoff) continue;
        const day = days.get(date) ?? {date, sales: 0, oos_hours: 0, activity: 0, positions: 0};
        day.sales += sales; day.oos_hours += oos_hours; day.activity += activity; day.positions++;
        days.set(date, day);
      }
    }
    return {run_id: report.run_id, target_date: rows[0].target_date, rows,
      history: [...days.values()].sort((a,b) => a.date.localeCompare(b.date)).slice(-42)};
  }
  if (path.startsWith('/pairs/')) {
    const [store, product] = path.split('/').slice(2).map(Number);
    const prediction = all.find((r) => r.store_id === store && r.product_id === product);
    if (!prediction) throw new ApiError(404, 'Для этой пары нет прогноза');
    const history = ((await load.history())[`${store}-${product}`] ?? []).filter(h => h[0] <= (params.horizon === undefined ? report.asof : prediction.target_date)).slice(-42);
    return { prediction, history: history.map(([date, sales, oos_hours, activity]) => ({ date, sales, oos_hours, activity })) };
  }
  const { sort = 'lost_demand', descending = true, limit = 50, offset = 0 } = params;
  const rows = all.filter((r) =>
    (params.city === undefined || r.city_id === params.city)
    && (params.category === undefined || r.first_category_id === params.category)
    && (params.store === undefined || r.store_id === params.store)
    && (params.product === undefined || r.product_id === params.product)
    && (params.before_slot === undefined || r.onset_slot <= params.before_slot)
    && (!params.observed_only || (r.oos_today ?? 0) > 0)
    && r.probability >= (params.min_risk ?? 0) && (!params.alerts_only || r.alert === 1));
  rows.sort((a, b) => Number(a[sort] === null) - Number(b[sort] === null) || (descending ? (b[sort] ?? 0) - (a[sort] ?? 0) : (a[sort] ?? 0) - (b[sort] ?? 0)) || b.lost_demand - a.lost_demand || a.store_id - b.store_id || a.product_id - b.product_id);
  return {
    run_id: (await load.report()).run_id, total: rows.length, alerts: rows.filter((r) => r.alert).length, ...observed(rows),
    lost_demand: rows.reduce((a, r) => a + r.lost_demand, 0), rows: rows.slice(offset, offset + limit),
  };
}
