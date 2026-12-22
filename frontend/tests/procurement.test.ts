import { expect,it } from 'vitest';
import { planOrders,summarize } from '../src/features/forecast/procurement';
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
