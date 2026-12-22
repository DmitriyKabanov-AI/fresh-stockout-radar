import { useQuery } from '@tanstack/react-query';
import { exportUrl } from '../../api/client';
import type { PredictionPage, ScenarioQuery, ScenarioResult } from '../../api/types';
import { parseRiskCsv } from '../risks/riskExcel';
import { slotTime } from '../../lib/format';

export interface ProcurementRow {
  date: string; city: number; store: number; product: number;
  risk: number; onset: string; demand: number; loss: number;
}
export interface OrderRow extends ProcurementRow {
  key: string; confirmed: number; suggested: number; covered: number; remaining: number;
}
export const rowKey = (r: ProcurementRow) => [r.date,r.store,r.product].join(':');
export const nonnegative = (n: number) => Number.isFinite(n) ? Math.max(0,n) : 0;
// Model loss is already probability-weighted. Do not multiply by risk a second time.
export function planOrders(rows: ProcurementRow[], reserve: number, confirmed: Record<string, number>): OrderRow[] {
  return rows.map(r => {
    const key = rowKey(r);
    const loss = nonnegative(r.loss);
    const existing = nonnegative(confirmed[key] ?? 0);
    // Round up to 0.01 normalized unit; this is not a physical pack quantity.
    const gap = Math.max(0, loss * (1 + nonnegative(reserve)/100) - existing);
    const suggested = gap > 0 ? Math.max(0, Math.ceil(gap*100 - 1e-8)/100) : 0;
    return {...r, loss, key, confirmed: existing, suggested, covered: Math.min(loss, existing), remaining: Math.max(0,loss-existing)};
  });
}
// A limited order is allocated to each store/SKU, not subtracted from the network total.
// First cover the expected uncovered loss, then the safety reserve. All orders use cents.
export function allocateOrders(rows: OrderRow[], limit?: number) {
  const targets=rows.map(r=>Math.round(r.suggested*100));
  const target=targets.reduce((a,b)=>a+b,0);
  const available=limit===undefined?target:Math.min(target,Math.floor(nonnegative(limit)*100+1e-8));
  const needs=rows.map((r,i)=>Math.min(targets[i],Math.ceil(r.remaining*100-1e-8)));
  const allocate=(caps:number[], budget:number)=>{
    const total=caps.reduce((a,b)=>a+b,0);
    if(budget>=total) return caps;
    if(!total || !budget) return caps.map(()=>0);
    const exact=caps.map(n=>n*budget/total);
    const units=exact.map(Math.floor);
    const rank=exact.map((n,i)=>({i,f:n-units[i]})).sort((a,b)=>b.f-a.f||a.i-b.i);
    let left=budget-units.reduce((a,b)=>a+b,0);
    for(const {i} of rank) if(left>0 && units[i]<caps[i]) {units[i]++;left--;}
    return units;
  };
  const first=allocate(needs,available);
  const rest=allocate(targets.map((n,i)=>n-first[i]),available-first.reduce((a,b)=>a+b,0));
  return rows.map((r,i)=>{
    const ordered=(first[i]+rest[i])/100;
    const closed=Math.min(r.remaining,ordered);
    return {...r,ordered,closed,after:Math.max(0,r.remaining-closed),
      reserveAfter:Math.max(0,r.confirmed+ordered-r.loss)};
  });
}
export function summarize(rows: OrderRow[]) {
  return rows.reduce((a,r)=>({
    demand:a.demand+r.demand, loss:a.loss+r.loss, confirmed:a.confirmed+r.confirmed,
    suggested:a.suggested+r.suggested, covered:a.covered+r.covered, remaining:a.remaining+r.remaining,
    count:a.count+Number(r.suggested>0)
  }),{demand:0,loss:0,confirmed:0,suggested:0,covered:0,remaining:0,count:0});
}
export function useProcurement(runId:string, query:ScenarioQuery, result?:ScenarioResult) {
  return useQuery({
    queryKey:['forecast-procurement',runId,query.city,query.category,query.store,query.product,result?.target_date,result?.days,result?.summary.pairs],
    enabled:!!result && result.method==='direct_ml' && result.summary.pairs>0,
    staleTime: 60_000,
    queryFn:async ({signal}):Promise<ProcurementRow[]> => {
      if(!result) return [];
      const params={city:query.city,category:query.category,store:query.store,product:query.product,horizon:result.days,sort:'lost_demand' as const,descending:true};
      let rows:ProcurementRow[];
      if(__MOCK__) {
        const {handle}=await import('../../mocks/handlers');
        const page=await handle('/predictions',{...params,limit:Infinity,offset:0}) as PredictionPage;
        if(page.run_id!==runId) throw new Error('Расчёт обновился. Повторите прогноз.');
        rows=page.rows.map(r=>({date:r.target_date, city:r.city_id,store:r.store_id,product:r.product_id,risk:r.probability,onset:slotTime(r.onset_slot),demand:r.demand_forecast,loss:r.lost_demand}));
      } else {
        const response=await fetch(exportUrl(params),{signal});
        if(!response.ok) {
          const body=await response.json().catch(()=>null);
          throw new Error(body?.detail || 'Не удалось загрузить план закупок (HTTP '+response.status+').');
        }
        rows=parseRiskCsv(await response.text()).slice(1).map(r=>({date:String(r[0]),city:Number(r[1]),store:Number(r[2]),product:Number(r[3]),risk:Number(r[5]),onset:String(r[6]),demand:Number(r[9]),loss:Number(r[8])}));
      }
      if(rows.length!==result.summary.pairs || rows.some(r=>r.date!==result.target_date || ![r.city,r.store,r.product,r.risk,r.demand,r.loss].every(Number.isFinite) || r.risk<0 || r.risk>1 || r.demand<0 || r.loss<0) || new Set(rows.map(rowKey)).size!==rows.length) {
        throw new Error('Срез закупок не совпадает с прогнозом. Повторите расчёт.');
      }
      return rows;
    }
  });
}
