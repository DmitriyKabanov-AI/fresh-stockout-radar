import type { AvailabilityCategory, AvailabilityCounts } from '../../api/types';

/** Ordinary procurement is the demand already covered by ML, in normalized
 * units. The additional budget is allocated proportionally to daily lost
 * demand across the network; counts are expectations, not physical units. */
export function purchaseCoverage(demand: number, loss: number, percent: number) {
  if (!(loss > 0) || !(percent > 0) || !Number.isFinite(demand) || !Number.isFinite(loss) || !Number.isFinite(percent)) return 0;
  const ordinary = Math.round(Math.max(0, demand - loss) * 100) / 100;
  const budget = Math.round(ordinary * percent) / 100;
  return Math.min(1, budget / loss);
}

export function applyPurchaseCoverage(categories: AvailabilityCategory[], coverage: number): AvailabilityCategory[] {
  if (!(coverage > 0)) return categories;
  return categories.map(c => ({...c, forecast: c.forecast.map(([ok, risk, out, unknown]): AvailabilityCounts => {
    const restored = out * Math.min(1, coverage);
    return [ok + restored, risk, Math.max(0, out - restored), unknown];
  })}));
}

export function lossAfterPurchase(demand: number, loss: number, percent: number) {
  return loss * (1 - purchaseCoverage(demand, loss, percent));
}
