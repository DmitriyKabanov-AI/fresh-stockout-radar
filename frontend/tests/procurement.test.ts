import { expect,it } from 'vitest';
import { allocateOrders,allocateScenarioOrders,baseOrderAmount,orderAmountForPercent,orderPercentForAmount,planOrders,summarize } from '../src/features/forecast/procurement';
const source={date:'2025-05-22',city:0,store:4,product:8,risk:.4,onset:'12:00',demand:10,loss:3.25};
it('заказ на основе уже взвешенных потерь, с резервом и подтверждённым пополнением',()=>{
  const [r]=planOrders([source],20,{'2025-05-22:4:8':1});
  expect(r.suggested).toBe(2.9);
  expect(r.remaining).toBe(2.25);
  expect(summarize([r]).loss).toBe(3.25);
  expect(summarize([r]).count).toBe(1);
});
it('пополнения не переносятся между SKU и датами, заказ не отрицателен',()=>{
  const rows=planOrders([source,{...source,date:'2025-05-23'},{...source,product:9}],0,{'2025-05-22:4:8':99});
  expect(rows.map(r=>r.suggested)).toEqual([0,3.25,3.25]);
  expect(summarize(rows).remaining).toBe(6.5);
});

it('лимит сначала закрывает дефицит по парам, затем создаёт резерв',()=>{
  const rows=planOrders([source,{...source,product:9}],20,{'2025-05-22:4:8':1});
  const limited=allocateOrders(rows,2);
  expect(limited.reduce((a,r)=>a+r.ordered,0)).toBeCloseTo(2);
  expect(limited.reduce((a,r)=>a+r.after,0)).toBeCloseTo(3.5);
  expect(limited.every(r=>r.reserveAfter===0)).toBe(true);
  const middle=allocateOrders(rows,6);
  expect(middle.reduce((a,r)=>a+r.after,0)).toBeCloseTo(0);
  expect(middle.reduce((a,r)=>a+r.reserveAfter,0)).toBeCloseTo(.5);
  const full=allocateOrders(rows);
  expect(full.map(r=>r.ordered)).toEqual(rows.map(r=>r.suggested));
  expect(full.reduce((a,r)=>a+r.after,0)).toBe(0);
  expect(full.reduce((a,r)=>a+r.reserveAfter,0)).toBeCloseTo(1.3);
});
it('излишек одного товара не закрывает дефицит другого',()=>{
  const rows=planOrders([source,{...source,product:9}],0,{'2025-05-22:4:8':99});
  const result=allocateOrders(rows,0);
  expect(result[0].reserveAfter).toBe(95.75);
  expect(result[1].after).toBe(3.25);
});

it('сценарный объём и отклонение взаимно переводятся без потери заказа',()=>{
  const rows=planOrders([source,{...source,product:9}],0,{'2025-05-22:4:8':1});
  const base=baseOrderAmount(rows);
  expect(base).toBe(5.5);
  expect(orderAmountForPercent(base,-50)).toBe(2.75);
  expect(orderPercentForAmount(base,2.75)).toBe(-50);
  expect(orderAmountForPercent(base,100)).toBe(11);
  const low=allocateScenarioOrders(rows,2.75);
  expect(low.reduce((a,r)=>a+r.ordered,0)).toBeCloseTo(2.75);
  expect(low.reduce((a,r)=>a+r.after,0)).toBeCloseTo(2.75);
  const high=allocateScenarioOrders(rows,11);
  expect(high.reduce((a,r)=>a+r.ordered,0)).toBeCloseTo(11);
  expect(high.reduce((a,r)=>a+r.after,0)).toBe(0);
  expect(high.reduce((a,r)=>a+r.reserveAfter,0)).toBeCloseTo(5.5);
  expect(orderAmountForPercent(0,50)).toBe(0);
});
