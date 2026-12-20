import type { PredictionRow, Report, ScenarioQuery, ScenarioResult } from '../api/types';

export function simulate(report: Report, rows: PredictionRow[], profiles: Record<string, number[][]>, q: ScenarioQuery): ScenarioResult {
  const scope = rows.filter(r => (q.city == null || r.city_id === q.city) &&
    (q.category == null || r.first_category_id === q.category) && (q.store == null || r.store_id === q.store) &&
    (q.product == null || r.product_id === q.product));
  const days = Math.max(1, Math.min(30, q.days ?? 7));
  const threshold = q.threshold ?? report.cost.threshold;
  const group_by = q.group_by ?? 'product';
  const daily = Array.from({ length: days }, (_, i) => {
    const d = new Date(report.target_date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), expected: 0, alerts: 0 };
  });
  const firstDow = (new Date(daily[0].date + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const groups = new Map<number, ScenarioResult['groups'][number]>();
  let pairs = 0, expected_pair_days = 0;
  for (const r of scope) {
    const id = group_by === 'category' ? r.first_category_id : group_by === 'store' ? r.store_id : r.product_id;
    const g = groups.get(id) ?? { id, total: 0, pairs: 0, expected: 0, alerts: 0, expected_pair_days: 0, mean_risk: null };
    groups.set(id, g);
    g.total++;
    const profile = profiles[r.store_id + '-' + r.product_id];
    const n = profile?.reduce((s, v) => s + v[0], 0) ?? 0;
    if (days > 1 && n < 7) continue;
    const prior = n ? profile.reduce((s, v) => s + v[1], 0) / n : 0;
    pairs++;
    g.pairs++;
    let sum = 0;
    daily.forEach((d, i) => {
      const [count, positive] = profile?.[(firstDow + i) % 7] ?? [0, 0];
      const seasonal = (positive + 4 * prior) / (count + 4);
      const p = i === 0 ? r.probability : r.probability / (i + 1) + seasonal * (1 - 1 / (i + 1));
      d.expected += p;
      d.alerts += Number(p >= threshold);
      sum += p;
      if (i === days - 1) {
        g.expected += p;
        g.alerts += Number(p >= threshold);
      }
    });
    g.expected_pair_days += sum;
    expected_pair_days += sum;
  }
  const ranking = [...groups.values()].map(g => ({ ...g, mean_risk: g.pairs ? g.expected / g.pairs : null }))
    .sort((a, b) => b.expected - a.expected || a.id - b.id);
  return {
    run_id: report.run_id, asof: report.asof, days, threshold, group_by, target_date: daily[days - 1].date,
    method: days === 1 ? 'ml' : 'weekday_scenario', lookback: 56, min_history: 7,
    summary: { total: scope.length, pairs, expected: daily[days - 1].expected, alerts: daily[days - 1].alerts, expected_pair_days },
    daily, groups: ranking,
  };
}
