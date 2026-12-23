import type { PredictionFull } from '../../api/types';

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Same remaining-loss fraction as the network analytics. The saved model
 * and historical observations are not changed by a purchase scenario. */
export function pairScenario(p: PredictionFull, lossFactor: number) {
  const factor = Number.isFinite(lossFactor) ? clamp(lossFactor, 0, 1) : 1;
  let cumulative=0;
  const baselineRisk=p.onset_dist.map(v=>clamp((cumulative+=v)*p.probability,0,1));
  const adjustedRisk=baselineRisk.map(v=>v*factor);
  const baselineHours=p.expected_hours;
  const adjustedHours=baselineHours*factor;
  const baselineLoss=p.lost_demand;
  const adjustedLoss=baselineLoss*factor;
  const baselineSales=Math.max(0,p.demand_forecast-baselineLoss);
  const adjustedSales=Math.max(0,p.demand_forecast-adjustedLoss);
  // Reconstruct hourly loss weights using the saved ML duration adjustment.
  // The profile and onset distribution were rounded when saved; the daily
  // forecast remains authoritative for the day's total loss and sales.
  const shape=baselineRisk.slice(0,p.profile.length);
  const total=shape.reduce((a,b)=>a+b,0);
  const hourlyLoss=p.profile.map((d,i)=>d*clamp((shape[i]??0)*baselineHours/Math.max(1e-9,total),0,1));
  const hourlySales=p.profile.map((d,i)=>Math.max(0,d-hourlyLoss[i]));
  const adjustedHourlySales=p.profile.map((d,i)=>Math.max(0,d-hourlyLoss[i]*factor));
  return {factor,baselineRisk,adjustedRisk,baselineHours,adjustedHours,baselineLoss,adjustedLoss,baselineSales,adjustedSales,hourlySales,adjustedHourlySales};
}
export type PairScenario = ReturnType<typeof pairScenario>;
