import { expect, it } from 'vitest';
import type { AvailabilityCategory } from '../src/api/types';
import { applySupplyScenario, scenarioCurve, extendForecastCycle } from '../src/features/analytics/supplyScenario';

it('сценарий ограничивает покрытие дефицитом и сохраняет число позиций и факт',()=>{
  const categories:AvailabilityCategory[]=[
    {category_id:1,fact:[3,2,5,0],forecast:[[6,2,2,0],[4,2,4,0],[2,2,6,0]]},
    {category_id:2,fact:[4,0,6,0],forecast:[[8,0,2,0],[6,0,4,0],[4,0,6,0]]},
  ];
  const supplied=applySupplyScenario(categories,[{slot:1,qty:5,enabled:true},{slot:2,qty:30,enabled:true},{slot:0,qty:99,enabled:false}]);
  expect(scenarioCurve(supplied,3)).toEqual([4,3,0]);
  expect(supplied[0].forecast[1]).toEqual([6.5,2,1.5,0]);
  for(let i=0;i<categories.length;i++){
    expect(supplied[i].fact).toEqual(categories[i].fact);
    for(const slot of supplied[i].forecast)expect(slot.reduce((a,b)=>a+b,0)).toBeCloseTo(10);
  }
  expect(applySupplyScenario(categories,[{slot:0,qty:20,enabled:false}])).toEqual(categories);
});

it('резерв покрывает последующий дефицит после часа пополнения',()=>{
  const rows:AvailabilityCategory[]=[{category_id:1,fact:[5,0,5,0],forecast:[[10,0,0,0],[5,0,5,0],[2,0,8,0]]}];
  expect(scenarioCurve(applySupplyScenario(rows,[{slot:0,qty:10,enabled:true}]),3)).toEqual([0,0,0]);
  expect(scenarioCurve(applySupplyScenario(rows,[{slot:1,qty:10,enabled:true}]),3)).toEqual([0,0,0]);
});

it('больший ранний объём изменяет последующие часы, не меняя прошлое',()=>{
  const rows:AvailabilityCategory[]=[{category_id:1,fact:[5,0,5,0],forecast:[[9,0,1,0],[8,0,2,0],[2,0,8,0],[0,0,10,0]]}];
  const run=(qty:number)=>scenarioCurve(applySupplyScenario(rows,[{slot:1,qty,enabled:true}]),4);
  expect(run(2)).toEqual([1,0,6,8]);
  expect(run(5)).toEqual([1,0,3,5]);
  expect(run(20)).toEqual([1,0,0,0]);
});

it('ночное продолжение сохраняет последний ML-срез, пополнение в полночь действует только с 00:00',()=>{
  const row:AvailabilityCategory={category_id:1,fact:[8,0,2,0],forecast:Array.from({length:16},()=>[2,0,8,0])};
  const rows=extendForecastCycle([row]);
  expect(rows[0].forecast).toHaveLength(24);
  expect(rows[0].forecast[23]).toEqual(row.forecast[15]);
  expect(row.forecast).toHaveLength(16);
  const curve=scenarioCurve(applySupplyScenario(rows,[{slot:18,qty:3,enabled:true}]),24);
  expect(curve.slice(15)).toEqual([8,8,8,5,5,5,5,5,5]);
});
