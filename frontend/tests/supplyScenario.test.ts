import { expect, it } from 'vitest';
import type { AvailabilityCategory, RecoveryProfile } from '../src/api/types';
import { scenarioImpact, applySupplyPeriod, applySupplyScenario, scenarioCurve, extendForecastCycle, nightCoverage } from '../src/features/analytics/supplyScenario';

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

it('ночное продолжение сохраняет последний ML-срез, пополнение действует только с заданного часа',()=>{
  const row:AvailabilityCategory={category_id:1,fact:[8,0,2,0],forecast:Array.from({length:16},()=>[2,0,8,0])};
  const rows=extendForecastCycle([row]);
  expect(rows[0].forecast).toHaveLength(24);
  expect(rows[0].forecast[23]).toEqual(row.forecast[15]);
  expect(row.forecast).toHaveLength(16);
  const curve=scenarioCurve(applySupplyScenario(rows,[{slot:18,qty:3,enabled:true}]),24);
  expect(curve.slice(15)).toEqual([8,8,8,5,5,5,5,5,5]);
});


it('ночной профиль добавляет только первые дефициты из оставшихся позиций и учитывает пополнение',()=>{
  const row:AvailabilityCategory={category_id:7,fact:[8,0,2,0],
    forecast:Array.from({length:16},()=>[40,10,40,10])};
  const hours=Array.from({length:8},(_,i)=>({slot:16+i,hour:16+i,
    at_risk:100,onsets:i===0||i===2?20:0,probability:i===0||i===2?.2:0}));
  const scope={days:28,pair_days:100,hours:[],mean_wait_hours:null,complete_episodes:0,night_onset:hours};
  const profile:RecoveryProfile={version:1,run_id:'test',start:'2025-05-24',end:'2025-06-20',source:'demo',lookback:28,
    network:scope,categories:[]};
  const all=extendForecastCycle([row],profile);
  expect(nightCoverage([row],profile)).toBe('full');
  expect(nightCoverage([row])).toBe('missing');
  const base=scenarioCurve(all,24);
  expect(base.slice(15,20)).toEqual([40,50,50,58,58]);
  expect(all[0].forecast.slice(0,16)).toEqual(row.forecast);
  expect(all[0].fact).toEqual(row.fact);
  for(const counts of all[0].forecast)expect(counts.reduce((sum,n)=>sum+n,0)).toBeCloseTo(100);
  expect(scenarioCurve(applySupplyScenario(all,[{slot:18,qty:10,enabled:true}]),24).slice(15,20)).toEqual([40,50,50,48,48]);
  expect(extendForecastCycle(all,profile)).toEqual(all);
});

it('резерв и сохраняющееся покрытие переходят через полночь без повторного списания',()=>{
  const day=(outs:number[]) : AvailabilityCategory[]=>[
    {category_id:1,fact:[0,0,10,0],forecast:outs.map(out=>[10-out,0,out,0])}
  ];
  const days=[day([2,5]), day([5,8]), day([8,10])];
  const result=applySupplyPeriod(days,[{slot:1,qty:7,enabled:true}]);
  expect(scenarioCurve(result[0].categories,2)).toEqual([2,0]);
  expect(result[0].reserve).toEqual([0,2]);
  expect(result[1].carryIn).toBe(7);
  expect(scenarioCurve(result[1].categories,2)).toEqual([0,0]);
  expect(result[1].reserve).toEqual([2,6]);
  expect(result[2].carryIn).toBe(14);
  expect(result[2].reserve).toEqual([6,11]);
  expect(result[2].categories[0].forecast[0]).toEqual([10,0,0,0]);
  expect(days[0][0].forecast[1]).toEqual([5,0,5,0]);
  expect(applySupplyPeriod(days,[{slot:1,qty:7,enabled:false}]).map(d=>d.categories)).toEqual(days);
});

it('при естественном уменьшении дефицита не восстанавливается уже использованный резерв',()=>{
  const days:AvailabilityCategory[][]=[
    [{category_id:1,fact:[5,0,5,0],forecast:[[5,0,5,0]]}],
    [{category_id:1,fact:[8,0,2,0],forecast:[[8,0,2,0]]}],
  ];
  const result=applySupplyPeriod(days,[{slot:0,qty:5,enabled:true}]);
  expect(result[1].carryIn).toBe(5);
  expect(result[1].reserve[0]).toBe(5);
  expect(result[1].categories[0].forecast[0]).toEqual([10,0,0,0]);
});

it('потенциальные продажи теряются даже при полном дефиците; пополнения снижают потери и ожидание',()=>{
  const rows: AvailabilityCategory[] = [{category_id:1,fact:[0,0,10,0],forecast:Array.from({length:24},()=>[0,0,10,0])}];
  const days = [{targetDate:'2025-05-22',rows},{targetDate:'2025-05-23',rows}];
  const profile = {version:1,origin:'2025-05-21',start:'2025-03-01',unit:'normalized_sales_per_position_hour',method:'CatBoostRegressor',observations:10,validation_mae:0,categories:[{id:1,observations:10,rates:Array.from({length:7},()=>Array(24).fill(.5))}]};
  const adjusted=applySupplyPeriod(days.map(d=>d.rows),[{slot:6,qty:5,enabled:true}]).map(d=>d.categories);
  const impact=scenarioImpact(days,adjusted,profile);
  expect(impact[0].baselineLoss[23]).toBe(120);
  expect(impact[0].scenarioLoss[23]).toBe(75);
  expect(impact[1].periodBaselineLoss[23]).toBe(240);
  expect(impact[1].periodScenarioLoss[23]).toBe(90);
  expect(impact[0].meanWait[23]).toBe(15);
  expect(scenarioImpact(days,days.map(d=>d.rows),profile)[0].meanWait[23]).toBe(24);
  expect(scenarioImpact(days,adjusted)[0].baselineLoss[23]).toBeNull();
});
