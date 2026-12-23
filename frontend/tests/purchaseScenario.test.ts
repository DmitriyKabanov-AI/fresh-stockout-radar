import { expect, it } from 'vitest';
import { purchaseCoverage, applyPurchaseCoverage, lossAfterPurchase } from '../src/features/analytics/purchaseScenario';
import type { AvailabilityCategory } from '../src/api/types';

it('закупка рассчитывается от обычного спроса, а не от нулевых остатков',()=>{
  expect(purchaseCoverage(110,10,5)).toBe(.5);
  expect(lossAfterPurchase(110,10,10)).toBe(0);
  expect(purchaseCoverage(110,10,50)).toBe(1);
  expect(purchaseCoverage(10,10,50)).toBe(0);
  expect(purchaseCoverage(110,10,0)).toBe(0);
});
it('сценарий сохраняет число позиций, факт и исходные прогнозы',()=>{
  const rows:AvailabilityCategory[]=[{category_id:1,fact:[9,0,9,2],forecast:[[9,4,5,2],[4,4,10,2]]}];
  const result=applyPurchaseCoverage(rows,.5);
  expect(result[0].forecast).toEqual([[11.5,4,2.5,2],[9,4,5,2]]);
  expect(result[0].fact).toEqual(rows[0].fact);
  expect(rows[0].forecast[1]).toEqual([4,4,10,2]);
  expect(applyPurchaseCoverage(rows,0)).toBe(rows);
});
