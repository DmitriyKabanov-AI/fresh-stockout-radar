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
