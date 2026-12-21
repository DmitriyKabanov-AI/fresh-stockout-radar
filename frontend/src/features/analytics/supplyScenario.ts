import type { AvailabilityCategory, AvailabilityCounts } from '../../api/types';

export type Supply = { slot: number; qty: number; enabled: boolean };

/**
 * What-if: дополнительное пополнение покрывает до qty ожидаемых позиций
 * в выбранный час; неиспользованный объём не переносится на будущие часы. Восстановленные позиции остаются в наличии до конца цикла. Это не прогноз остатков или маршрутов.
 * Ёмкость распределяется пропорционально прогнозируемому дефициту сети.
 * Факт, вероятности ML и число позиций не изменяются.
 */
export function applySupplyScenario(categories: AvailabilityCategory[], supplies: Supply[]): AvailabilityCategory[] {
  const slots = Math.max(0, ...categories.map(c => c.forecast.length));
  const covered = categories.map(()=>0);
  const history: number[][] = [];
  for(let i=0;i<slots;i++){
    const remaining = categories.map((c,j)=>Math.max(0,(c.forecast[i]?.[2]??0)-covered[j]));
    const out=remaining.reduce((a,b)=>a+b,0);
    const capacity=supplies.reduce((n,s)=>n+(s.enabled&&s.slot===i?Math.max(0,s.qty):0),0);
    const share=out>0?Math.min(1,capacity/out):0;
    remaining.forEach((v,j)=>{covered[j]+=v*share;});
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
