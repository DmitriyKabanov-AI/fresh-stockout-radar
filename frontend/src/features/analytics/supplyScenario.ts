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

export type SupplyScenarioDay = {
  categories: AvailabilityCategory[];
  reserve: number[];
  carryIn: number;
};

/**
 * Последовательный сценарий в позициях. Свободный резерв переносится
 * между сутками. Выделенное покрытие сохраняется в пределах дефицита
 * той же категории. Если потребность уменьшается, освобождение ранее
 * использованного объёма не предполагается: его расход неизвестен.
 * Новые пополнения поступают в заданные часы каждого дня.
 * Физические остатки и расход в штуках из этих агрегатов не выводятся.
 * Базовые прогнозы, число позиций и факт остаются неизменными.
 */
export function applySupplyPeriod(days: AvailabilityCategory[][], supplies: Supply[]): SupplyScenarioDay[] {
  const covered = new Map<number, number>();
  let reserve = 0;
  return days.map(categories => {
    const carryIn = reserve + [...covered.values()].reduce((a,b)=>a+b,0);
    const ids = new Set(categories.map(c=>c.category_id));
    for (const id of covered.keys()) if (!ids.has(id)) covered.delete(id);
    const slots = Math.max(0, ...categories.map(c=>c.forecast.length));
    const adjusted = categories.map(c=>({...c,forecast: [] as AvailabilityCounts[]}));
    const reserves: number[] = [];
    for (let i=0; i<slots; i++) {
      const remaining = categories.map(c=>{
        const out = c.forecast[i]?.[2] ?? 0;
        const retained = Math.min(out, covered.get(c.category_id) ?? 0);
        covered.set(c.category_id, retained);
        return Math.max(0,out-retained);
      });
      reserve += supplies.reduce((n,s)=>n+(s.enabled&&s.slot===i?Math.max(0,s.qty):0),0);
      const out = remaining.reduce((a,b)=>a+b,0);
      const share = out>0?Math.min(1,reserve/out):0;
      reserve = Math.max(0,reserve-out*share);
      categories.forEach((c,j)=>{
        const counts = c.forecast[i];
        if (!counts) return;
        const [ok,risk,deficit,unknown] = counts;
        const restored = Math.min(deficit,(covered.get(c.category_id)??0)+remaining[j]*share);
        covered.set(c.category_id,restored);
        adjusted[j].forecast.push([ok+restored,risk,Math.max(0,deficit-restored),unknown]);
      });
      reserves.push(reserve);
    }
    return {categories:adjusted,reserve:reserves,carryIn};
  });
}

export function applySupplyScenario(categories: AvailabilityCategory[], supplies: Supply[]): AvailabilityCategory[] {
  return applySupplyPeriod([categories],supplies)[0].categories;
}

export const scenarioCurve = (categories: AvailabilityCategory[], slots: number, segment: 0 | 2 = 2) =>
  Array.from({length:slots},(_,i)=>categories.reduce((n,c)=>n+(c.forecast[i]?.[segment] ?? 0),0));
