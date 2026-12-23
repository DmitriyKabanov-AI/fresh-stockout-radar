import { expect,it } from 'vitest';
import type { PredictionFull } from '../src/api/types';
import { pairScenario } from '../src/features/risks/pairScenario';
const prediction={probability:.8,onset_dist:[.25,.25,.5],expected_hours:1.4,lost_demand:1.4,demand_forecast:3,profile:[1,1,1]} as PredictionFull;
it('закупка уменьшает почасовой дефицит и восстанавливает продажи без изменения ML',()=>{
  const copy=structuredClone(prediction);
  const s=pairScenario(prediction,.5);
  expect(s.baselineRisk).toEqual([.2,.4,.8]);
  expect(s.adjustedRisk).toEqual([.1,.2,.4]);
  expect(s.adjustedHours).toBeCloseTo(.7);
  expect(s.adjustedLoss).toBeCloseTo(.7);
  expect(s.adjustedSales).toBeCloseTo(2.3);
  expect(s.baselineSales).toBeCloseTo(1.6);
  expect(s.hourlySales.reduce((a,b)=>a+b,0)).toBeCloseTo(s.baselineSales);
  expect(s.adjustedHourlySales.reduce((a,b)=>a+b,0)).toBeCloseTo(s.adjustedSales);
  expect(prediction).toEqual(copy);
});
it('нулевой и полный сценарии сохраняют исходную линию и ограничивают покрытие',()=>{
  const base=pairScenario(prediction,1);
  expect(base.adjustedRisk).toEqual(base.baselineRisk);
  expect(base.adjustedHourlySales).toEqual(base.hourlySales);
  const full=pairScenario(prediction,0);
  expect(full.adjustedRisk).toEqual([0,0,0]);
  expect(full.adjustedHours).toBe(0);
  expect(full.adjustedLoss).toBe(0);
  expect(full.adjustedSales).toBe(prediction.demand_forecast);
  expect(full.adjustedHourlySales).toEqual(prediction.profile);
});
