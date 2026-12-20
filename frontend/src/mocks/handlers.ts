/** Ответы API для режима mock. Фикстуры получены прогоном scripts.engine demo на синтетике. */
import type { GroupRow, PredictionFull, PredictionQuery, ScenarioQuery, Report } from '../api/types';
import { simulate } from './scenario';
import { ApiError } from '../api/client';

type HistoryRow = [string, number, number, number];
const load = {
  report: async () => (await import('./fixtures/report.json')).default,
  eda: async () => (await import('./fixtures/eda.json')).default,
  predictions: async () => (await import('./fixtures/predictions.json')).default as PredictionFull[],
  history: async () =>
    (await import('./fixtures/history.json')).default as unknown as Record<string, HistoryRow[]>,
};

function group(rows: PredictionFull[], key: 'store_id' | 'product_id'): GroupRow[] {
  const groups = new Map<number, PredictionFull[]>();
  rows.forEach((r) => groups.set(r[key], [...(groups.get(r[key]) ?? []), r]));
  const sum = (items: PredictionFull[], f: (r: PredictionFull) => number) =>
    items.reduce((a, r) => a + f(r), 0);
  return [...groups].map(([id, items]) => {
    const slots = items.filter((r) => r.alert).map((r) => r.onset_slot).sort((a, b) => a - b);
    return {
      [key]: id, city_id: items[0].city_id, first_category_id: items[0].first_category_id,
      pairs: items.length, alerts: slots.length, observed_stockouts: items.filter(r=>r.oos_today>0).length,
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
  const all = await load.predictions();
  if (path === '/scenario') {
    return simulate(await load.report() as unknown as Report, all, (await import('./fixtures/month.json')).default as unknown as Record<string, [number, number | null][] >, params as ScenarioQuery);
  }
  if (path === '/stores') return group(all.filter((r) => params.city === undefined || r.city_id === params.city), 'store_id');
  if (path === '/products') {
    return group(all.filter((r) => params.category === undefined || r.first_category_id === params.category), 'product_id');
  }
  if (path.startsWith('/pairs/')) {
    const [store, product] = path.split('/').slice(2).map(Number);
    const prediction = all.find((r) => r.store_id === store && r.product_id === product);
    if (!prediction) throw new ApiError(404, 'Для этой пары нет прогноза');
    const history = (await load.history())[`${store}-${product}`] ?? [];
    return { prediction, history: history.map(([date, sales, oos_hours, activity]) => ({ date, sales, oos_hours, activity })) };
  }
  const { sort = 'lost_demand', descending = true, limit = 50, offset = 0 } = params;
  const rows = all.filter((r) =>
    (params.city === undefined || r.city_id === params.city)
    && (params.category === undefined || r.first_category_id === params.category)
    && (params.store === undefined || r.store_id === params.store)
    && (params.product === undefined || r.product_id === params.product)
    && (params.before_slot === undefined || r.onset_slot <= params.before_slot)
    && (!params.observed_only || r.oos_today > 0)
    && r.probability >= (params.min_risk ?? 0) && (!params.alerts_only || r.alert === 1));
  rows.sort((a, b) => (descending ? b[sort] - a[sort] : a[sort] - b[sort]) || b.lost_demand - a.lost_demand);
  return {
    run_id: (await load.report()).run_id, total: rows.length, alerts: rows.filter((r) => r.alert).length, observed_stockouts: rows.filter(r=>r.oos_today>0).length, observed_hours: rows.reduce((s,r)=>s+r.oos_today,0),
    lost_demand: rows.reduce((a, r) => a + r.lost_demand, 0), rows: rows.slice(offset, offset + limit),
  };
}
