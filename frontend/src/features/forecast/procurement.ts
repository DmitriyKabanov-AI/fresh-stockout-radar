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
// Largest-remainder allocation in integer hundredths. The same amount is
// used in the summary, each store/SKU row and the exported plan.
function distributeCents(weights:number[], budget:number) {
  const total=weights.reduce((a,b)=>a+b,0);
  if(!total || !budget) return weights.map(()=>0);
  if(budget===total) return weights;
  const exact=weights.map(n=>n*budget/total);
  const units=exact.map(Math.floor);
  const rank=exact.map((n,i)=>({i,f:n-units[i]})).sort((a,b)=>b.f-a.f||a.i-b.i);
  let left=budget-units.reduce((a,b)=>a+b,0);
  for(const {i} of rank) if(left>0 && weights[i]>0) {units[i]++;left--;}
  return units;
}
const cents=(n:number)=>Math.round(nonnegative(n)*100);
const totalCents=(rows:OrderRow[])=>rows.reduce((sum,r)=>sum+cents(r.suggested),0);
export const baseOrderAmount=(rows:OrderRow[])=>totalCents(rows)/100;
// The dataset has no ordinary purchase quantities. Demand already covered
// by the baseline ML forecast is the proxy for ordinary replenishment.
// Extra confirmed replenishments are not part of this reference.
export const ordinaryOrderAmount=(rows:ProcurementRow[])=>{
  const totals=rows.reduce((a,r)=>({demand:a.demand+r.demand,loss:a.loss+r.loss}),{demand:0,loss:0});
  return cents(Math.max(0,totals.demand-totals.loss))/100;
};
// 0% means ordinary procurement only; +10% means an additional 10% of it.
export const orderAmountForPercent=(ordinary:number, percentage:number)=>
  cents(ordinary*nonnegative(percentage)/100)/100;
export const orderPercentForAmount=(ordinary:number, amount:number)=>
  ordinary>0?nonnegative(amount)/ordinary*100:0;
function withAllocation(rows:OrderRow[], units:number[]) {
  return rows.map((r,i)=>{
    const ordered=units[i]/100;
    const closed=Math.min(r.remaining,ordered);
    return {...r,ordered,closed,after:Math.max(0,r.remaining-closed),
      reserveAfter:Math.max(0,r.confirmed+ordered-r.loss)};
  });
}
// For a precomputed per-SKU recommendation, keep the target cap.
export function allocateOrders(rows:OrderRow[], limit?:number) {
  const targets=rows.map(r=>cents(r.suggested));
  const target=targets.reduce((a,b)=>a+b,0);
  const available=limit===undefined?target:Math.min(target,Math.floor(nonnegative(limit)*100+1e-8));
  const needs=rows.map((r,i)=>Math.min(targets[i],Math.ceil(r.remaining*100-1e-8)));
  const first=distributeCents(needs,Math.min(available,needs.reduce((a,b)=>a+b,0)));
  const rest=distributeCents(targets.map((n,i)=>n-first[i]),available-first.reduce((a,b)=>a+b,0));
  return withAllocation(rows,first.map((n,i)=>n+rest[i]));
}
// For the interactive volume, baseline rows are planned at 0% reserve.
// An order below baseline covers part of the deficit; above baseline, the
// surplus becomes a reserve allocated by the remaining needs of each pair.
export function allocateScenarioOrders(rows:OrderRow[], amount:number) {
  const needs=rows.map(r=>cents(r.suggested));
  const base=needs.reduce((a,b)=>a+b,0);
  const available=base?cents(amount):0;
  if(available<=base) return withAllocation(rows,distributeCents(needs,available));
  const surplus=distributeCents(needs,available-base);
  return withAllocation(rows,needs.map((n,i)=>n+surplus[i]));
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
