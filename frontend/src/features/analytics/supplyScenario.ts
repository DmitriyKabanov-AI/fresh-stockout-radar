import type { AvailabilityCategory, AvailabilityCounts, RecoveryProfile } from '../../api/types';

export const CYCLE_SLOTS = 24;
export const SUPPLY_SLOTS = [0,6,12,18] as const;

/** Историческая условная вероятность первого дефицита в ночной час.
 * При нулевом/отсутствующем знаменателе категории используем общий профиль.
 * При отсутствии обоих профилей вероятность неизвестна, не подменяем её оценкой. */
export function nightRate(profile: RecoveryProfile | null | undefined, categoryId: number, slot: number): number | null {
  const local=profile?.categories.find(c=>c.id===categoryId)?.night_onset?.find(h=>h.slot===slot);
  const pooled=profile?.network.night_onset?.find(h=>h.slot===slot);
  for(const h of [local,pooled]){
    if(h && h.at_risk>0 && h.onsets>=0 && h.onsets<=h.at_risk){
      const p=h.onsets/h.at_risk;
      if(Number.isFinite(p))return p;
    }
  }
  return null;
}

export type NightCoverage = 'full' | 'partial' | 'missing' | 'model';
export function nightCoverage(categories:AvailabilityCategory[], profile?:RecoveryProfile|null):NightCoverage{
  const slots=categories.flatMap(c=>Array.from({length:Math.max(0,CYCLE_SLOTS-c.forecast.length)},(_,i)=>nightRate(profile,c.category_id,c.forecast.length+i)));
  if(!slots.length)return 'model';
  if(slots.every(p=>p===null))return 'missing';
  return slots.some(p=>p===null)?'partial':'full';
}

/** Вечерний ML-срез сохраняется, далее на ещё не дефицитные позиции
 * последовательно применяется историческая вероятность первого дефицита.
 * Не меняет дневной ML-прогноз, число позиций или скрытый факт.
 * При неизвестной вероятности переносим состояние без нового прироста. */
export function extendForecastCycle(categories: AvailabilityCategory[], profile?:RecoveryProfile|null): AvailabilityCategory[] {
  return categories.map(c=>{
    const last=c.forecast[c.forecast.length-1];
    if(!last || c.forecast.length>=CYCLE_SLOTS)return c;
    let [ok,risk,out,unknown]=last;
    const forecast=[...c.forecast];
    for(let i=forecast.length;i<CYCLE_SLOTS;i++){
      const p=nightRate(profile,c.category_id,i)??0;
      const newOut=(ok+risk)*p;
      ok*=1-p; risk*=1-p; out+=newOut;
      forecast.push([ok,risk,out,unknown]);
    }
    return {...c,forecast};
  });
}

export type Supply = { slot: number; qty: number; enabled: boolean };

/**
 * What-if: дополнительное пополнение покрывает до qty ожидаемых позиций
 * начиная с выбранного часа. Неиспользованная ёмкость остаётся резервом
 * до конца календарного дня 00:00–23:59 и предотвращает последующий дефицит.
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

export const scenarioCurve = (categories: AvailabilityCategory[], slots: number, segment: 0 | 2 = 2) =>
  Array.from({length:slots},(_,i)=>categories.reduce((n,c)=>n+(c.forecast[i]?.[segment] ?? 0),0));
