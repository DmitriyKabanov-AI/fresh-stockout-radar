import { expect, it } from 'vitest';
import { purchaseBalance, purchaseCoverage, applyPurchaseCoverage, lossAfterPurchase } from '../src/features/analytics/purchaseScenario';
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


it('различает закрытый спрос и неиспользованный бюджет закупки',()=>{
  expect(purchaseBalance(110,10,5)).toEqual({budget:5,covered:5,reserve:0,coverage:.5});
  expect(purchaseBalance(110,10,100)).toEqual({budget:100,covered:10,reserve:90,coverage:1});
  expect(purchaseBalance(110,10,0)).toEqual({budget:0,covered:0,reserve:0,coverage:0});
  expect(purchaseBalance(NaN,10,100)).toEqual({budget:0,covered:0,reserve:0,coverage:0});
});
