import type { AvailabilityCategory, AvailabilityCounts } from '../../api/types';

export const CYCLE_SLOTS = 24;
export const SUPPLY_SLOTS = [0,6,12,18] as const;

/** Продолжение до 05:00: после последнего ML-часа сохраняем базовый срез.
 * Ночные новые дефициты не прогнозируем, только применяем условные пополнения. */
export function extendForecastCycle(categories: AvailabilityCategory[]): AvailabilityCategory[] {
  return categories.map(c=>{
    const last=c.forecast[c.forecast.length-1];
    if(!last || c.forecast.length>=CYCLE_SLOTS)return c;
    return {...c,forecast:[...c.forecast,...Array.from({length:CYCLE_SLOTS-c.forecast.length},()=>[...last] as AvailabilityCounts)]};
  });
}

export type Supply = { slot: number; qty: number; enabled: boolean };

/**
 * What-if: дополнительное пополнение покрывает до qty ожидаемых позиций
 * начиная с выбранного часа. Неиспользованная ёмкость остаётся резервом
 * до конца цикла 06:00–05:00 и предотвращает последующий дефицит.
 * Восстановленные позиции остаются в наличии до конца цикла.
 * Это условный сценарий, не прогноз физических остатков или маршрутов.
 * Ёмкость распределяется пропорционально прогнозируемому дефициту сети.
 * Факт, вероятности ML и число позиций не изменяются.
 */
export function applySupplyScenario(categories: AvailabilityCategory[], supplies: Supply[]): AvailabilityCategory[] {
  const slots = Math.max(0, ...categories.map(c => c.forecast.length));
  const covered = categories.map(()=>0);
  const history: number[][] = [];
  let reserve=0;
  for(let i=0;i<slots;i++){
    const remaining = categories.map((c,j)=>Math.max(0,(c.forecast[i]?.[2]??0)-covered[j]));
    const out=remaining.reduce((a,b)=>a+b,0);
    reserve+=supplies.reduce((n,s)=>n+(s.enabled&&s.slot===i?Math.max(0,s.qty):0),0);
    const share=out>0?Math.min(1,reserve/out):0;
    remaining.forEach((v,j)=>{covered[j]+=v*share;});
    reserve=Math.max(0,reserve-out*share);
    history.push([...covered]);
  }
  return categories.map((c,j)=>({
    ...c,
    forecast:c.forecast.map(([ok,risk,out,unknown], i):AvailabilityCounts=>{
      const restored=Math.min(out,history[i][j]);
      return [ok+restored,risk,Math.max(0,out-restored),unknown];
    }),
  }));
}

export const scenarioCurve = (categories: AvailabilityCategory[], slots: number) =>
  Array.from({length:slots},(_,i)=>categories.reduce((n,c)=>n+(c.forecast[i]?.[2] ?? 0),0));
