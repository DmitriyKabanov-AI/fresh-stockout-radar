import type { AvailabilityCategory, AvailabilityCounts } from '../../api/types';

export type Supply = { slot: number; qty: number; enabled: boolean };

/**
 * What-if: дополнительное пополнение покрывает до qty ожидаемых позиций
 * с часа прибытия до конца цикла. Это не прогноз остатков или маршрутов.
 * Ёмкость распределяется пропорционально прогнозируемому дефициту сети.
 * Факт, вероятности ML и число позиций не изменяются.
 */
export function applySupplyScenario(categories: AvailabilityCategory[], supplies: Supply[]): AvailabilityCategory[] {
  const capacity = (slot: number) => supplies.reduce((n, s) => n + (s.enabled && s.slot <= slot ? Math.max(0, s.qty) : 0), 0);
  const slots = Math.max(0, ...categories.map(c => c.forecast.length));
  const reduction = Array.from({length: slots}, (_, slot) => {
    const expected = categories.reduce((n,c)=>n+(c.forecast[slot]?.[2] ?? 0),0);
    return expected > 0 ? Math.min(1, capacity(slot)/expected) : 0;
  });
  return categories.map(c=>({
    ...c,
    forecast:c.forecast.map(([ok,risk,out,unknown], i):AvailabilityCounts=>{
      const covered=out*reduction[i];
      return [ok+covered,risk,Math.max(0,out-covered),unknown];
    }),
  }));
}

export const scenarioCurve = (categories: AvailabilityCategory[], slots: number) =>
  Array.from({length:slots},(_,i)=>categories.reduce((n,c)=>n+(c.forecast[i]?.[2] ?? 0),0));
