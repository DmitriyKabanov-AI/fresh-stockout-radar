import type { AvailabilityCategory, AvailabilityCounts } from '../../api/types';

/** Ordinary procurement is the demand already covered by ML, in normalized
 * units. The additional budget is allocated proportionally to daily lost
 * demand across the network; counts are expectations, not physical units. */
export function purchaseBalance(demand: number, loss: number, percent: number) {
  const valid = [demand, loss, percent].every(Number.isFinite);
  const ordinary = valid ? Math.round(Math.max(0, demand - Math.max(0, loss)) * 100) / 100 : 0;
  const budget = valid ? Math.round(ordinary * Math.max(0, percent)) / 100 : 0;
  const covered = valid ? Math.min(Math.max(0, loss), budget) : 0;
  return {budget, covered, reserve: Math.max(0, budget - covered),
    coverage: valid && loss > 0 ? covered / loss : 0};
}

export function purchaseCoverage(demand: number, loss: number, percent: number) {
  return purchaseBalance(demand, loss, percent).coverage;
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
