import type { PredictionRow, Report, ScenarioQuery, ScenarioResult } from '../api/types';

type Month = Record<string, [number, number | null][]>;
function empty() { return { expected:0, alerts:0, evaluated:0, actual:0 as number|null, matched_expected:0 as number|null, correct:0, tp:0, fp:0, fn:0, tn:0 }; }
type Counts = ReturnType<typeof empty>;
function accumulate(c: Counts, p: number, y: number|null, threshold: number) {
  c.expected += p;
  const alert = p >= threshold;
  c.alerts += Number(alert);
  if (y === null) return;
  c.evaluated++;
  c.actual = (c.actual ?? 0) + y;
  c.matched_expected = (c.matched_expected ?? 0) + p;
  if (y === 1) alert ? c.tp++ : c.fn++;
  else alert ? c.fp++ : c.tn++;
  c.correct = c.tp + c.tn;
}
function nullable<T extends Counts>(c:T):T {
  if (!c.evaluated) { c.actual = null; c.matched_expected = null; }
  return c;
}
export function simulate(report: Report, rows: PredictionRow[], month: Month, q: ScenarioQuery): ScenarioResult {
  const scope = rows.filter(r => (q.city == null || r.city_id === q.city) &&
    (q.category == null || r.first_category_id === q.category) && (q.store == null || r.store_id === q.store) &&
    (q.product == null || r.product_id === q.product));
  const days = Math.max(1, Math.min(30, q.days ?? 7));
  const threshold = q.threshold ?? report.cost.threshold;
  const group_by = q.group_by ?? 'product';
  const daily = Array.from({length:days},(_,i)=>{
    const date = new Date(report.target_date+'T00:00:00Z');
    date.setUTCDate(date.getUTCDate()+i);
    return {...empty(),date:date.toISOString().slice(0,10)};
  });
  const groups = new Map<number, Counts & {id:number; total:number; pairs:number; expected_pair_days:number; mean_risk:number|null}>();
  for (const r of scope) {
    const id = group_by==='category'?r.first_category_id:group_by==='store'?r.store_id:r.product_id;
    const g = groups.get(id) ?? {...empty(),id,total:0,pairs:0,expected_pair_days:0,mean_risk:null};
    const values=month[r.store_id+'-'+r.product_id];
    if (!values || values.length < days) throw new Error('В демо отсутствует рассчитанный горизонт');
    g.total++;g.pairs++;
    daily.forEach((d,i)=>{
      const [p,y] = values[i];
      accumulate(d,p,y,threshold);
      g.expected_pair_days += p;
      if (i===days-1) accumulate(g,p,y,threshold);
    });
    groups.set(id,g);
  }
  const last = nullable(daily[days-1]);
  return {run_id:report.run_id,asof:report.asof,days,threshold,group_by,target_date:last.date,
    method:'direct_ml',lookback:0,min_history:0,
    summary:{...last,total:scope.length,pairs:scope.length,expected_pair_days:daily.reduce((s,d)=>s+d.expected,0)},
    daily:daily.map(nullable),
    groups:[...groups.values()].map(g=>({...nullable(g),mean_risk:g.pairs?g.expected/g.pairs:null})).sort((a,b)=>b.expected-a.expected||a.id-b.id)};
}
