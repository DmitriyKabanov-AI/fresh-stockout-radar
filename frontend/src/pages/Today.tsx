import { useState, type ReactNode } from 'react';
import type { AvailabilityCategory, RecoveryProfile } from '../api/types';
import { useAnalyticsParams, useAvailabilityMonth } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { useForecastSelection } from '../app/ForecastContext';
import { ShelfDay } from '../components/middle/ShelfDay';
import { AvailabilityCard } from '../features/analytics/AvailabilityCard';
import { SupplyControls } from '../features/analytics/SupplyControls';
import { applySupplyPeriod, scenarioImpact, scenarioCurve, extendForecastCycle, nightCoverage, CYCLE_SLOTS, SUPPLY_SLOTS } from '../features/analytics/supplyScenario';
import { categoryName, number } from '../lib/format';
import { applyPurchaseCoverage, purchaseCoverage, purchaseBalance } from '../features/analytics/purchaseScenario';

export default function Today({ categories, recovery, category, onCategory, topTable }: {
  categories: AvailabilityCategory[]; recovery?:RecoveryProfile|null; category: number | null;
  onCategory: (id: number | null) => void; topTable: ReactNode;
}) {
  const report = useReportData();
  const horizon = useAnalyticsParams().horizon ?? 1;
  const {draft, patch, maxDays, targetDate, purchasePercent, supplySettings, setSupplySettings} = useForecastSelection();
  const monthly = useAvailabilityMonth(report.run_id);
  const [chosenSlot, setSlot] = useState(() => Math.min(21, report.day_curve.length - 1));
  const slot = Math.max(0, Math.min(chosenSlot, CYCLE_SLOTS - 1));
  // Общая шкала меняет ту же дату, что и ползунок горизонта.
  // Запрос дневных срезов остаётся в Analytics (с прежним debounce).
  function selectPeriod(day:number, hour:number) {
    setSlot(hour);
    if(day!==draft.days)patch({days:day});
  }
  const length=CYCLE_SLOTS;
  const modelSlots=report.day_curve.length;
  const validProfile=recovery?.run_id===report.run_id?recovery:null;
  const profile=category==null?validProfile?.network:validProfile?.categories.find(c=>c.id===category);
  const scope=category==null?'Вся сеть':categoryName(category,report.labels.categories);
  const scopeKey=String(category??'network');
  // Четыре фиксированных сценарных окна; историческая статистика
  // берётся именно для соответствующего часа, а не для соседних часов.
  const typical=SUPPLY_SLOTS.map(slot=>profile?.hours.find(h=>h.slot===slot));
  const selected=category==null?categories:categories.filter(c=>c.category_id===category);
  const night=nightCoverage(selected,validProfile);
  const all=extendForecastCycle(categories,validProfile);
  const scoped=category==null?all:all.filter(c=>c.category_id===category);
  const balance = purchaseBalance(report.summary.demand, report.summary.lost_demand, purchasePercent);
  const coverage = balance.coverage;
  const purchased = applyPurchaseCoverage(scoped,coverage);
  const maxPairs=Math.round(scoped.reduce((n,c)=>n+c.fact.reduce((a,b)=>a+b,0),0));
  const supplies=SUPPLY_SLOTS.map((slot,i)=>{
    const saved=supplySettings[scopeKey]?.find(s=>s.slot===slot);
    const h=typical[i];
    return {slot,qty:Math.min(maxPairs,saved?.qty??(h&&h.observed>0?Math.round(h.mean_restored):0)),enabled:saved?.enabled??false};
  });
  // Один хронологический расчёт для всего периода и обоих режимов графика.
  const sourceDays = monthly.data?.days.slice().sort((a,b)=>a.horizon-b.horizon);
  const complete = sourceDays?.length===maxDays && sourceDays.every((d,i)=>d.horizon===i+1);
  const period = complete ? sourceDays.map(day=>({
    horizon:day.horizon, targetDate:day.target_date,
    rows:extendForecastCycle(day.categories,validProfile).filter(c=>category==null||c.category_id===category),
  })) : undefined;
  const purchaseReady = !purchasePercent || !!(complete && sourceDays.every(d=>Number.isFinite(d.demand) && Number.isFinite(d.lost_demand)));
  const purchasedPeriod = period && purchaseReady ? period.map((day,i)=>applyPurchaseCoverage(day.rows,
    purchaseCoverage(sourceDays![i].demand ?? 0,sourceDays![i].lost_demand ?? 0,purchasePercent))) : undefined;
  const calculated = purchasedPeriod ? applySupplyPeriod(purchasedPeriod,supplies) : undefined;
  const supplyActive = supplies.some(s=>s.enabled&&s.qty>0);
  // Counterfactual: calculate the same timed supply plan without the additional
  // purchasing budget. This shows its independent effect even when the joint
  // scenario has already closed all deficits.
  const compare = purchasePercent>0 && supplyActive;
  const supplyOnlyPeriod = compare && period ? applySupplyPeriod(period.map(d=>d.rows),supplies) : undefined;
  const selectedDay = calculated?.[horizon-1] ??
    applySupplyPeriod([purchased],horizon===1 ? supplies : [])[0];
  const waitingForPeriod = horizon>1 && !calculated && supplies.some(s=>s.enabled&&s.qty>0);
  const demandProfile = validProfile?.category_demand;
  const demand = demandProfile?.origin===report.holdout?.origin ? demandProfile : undefined;
  const impact = period && calculated
    ? scenarioImpact(period,calculated.map(d=>d.categories),demand)
    : undefined;
  const localImpact = impact?.[horizon-1] ?? (horizon===1 || !supplies.some(s=>s.enabled&&s.qty>0)
    ? scenarioImpact([{targetDate:report.target_date,rows:scoped}],[selectedDay.categories],demand)[0] : undefined);
  const changed=selectedDay.categories;
  const changedByCategory=new Map(changed.map(c=>[c.category_id,c]));
  const adjusted=applyPurchaseCoverage(all,coverage).map(c=>changedByCategory.get(c.category_id)??c);
  const baseline=scenarioCurve(scoped,length,0), scenario=scenarioCurve(changed,length,0);
  const deficit=scenarioCurve(scoped,length), remaining=scenarioCurve(changed,length);
  const purchasedCurve = scenarioCurve(purchased,length,0);
  const supplyOnly = compare && !waitingForPeriod
    ? scenarioCurve(supplyOnlyPeriod?.[horizon-1]?.categories ?? applySupplyPeriod([scoped],supplies)[0].categories,length,0)
    : undefined;
  const covered=Math.max(0,Math.round(deficit[slot]??0)-Math.round(remaining[slot]??0));
  const purchaseClosed=Math.max(0,Math.min(covered,Math.round(deficit[slot]??0)-Math.round(scenarioCurve(purchased,length)[slot]??0)));
  const supplyClosed=covered-purchaseClosed;
  const reserve=selectedDay.reserve[slot]??0;
  const carryIn=selectedDay.carryIn;
  const month = calculated && period?.map((day,i)=>({
    horizon:day.horizon, targetDate:day.targetDate,
    baseline:scenarioCurve(day.rows,length,0),
    scenario:scenarioCurve(calculated![i].categories,length,0),
    purchase:compare?scenarioCurve(purchasedPeriod![i],length,0):undefined,
    supplies:compare&&supplyOnlyPeriod?scenarioCurve(supplyOnlyPeriod[i].categories,length,0):undefined,
    impact:impact?.[i],
  }));
  return <div className="aw-network">
    <AvailabilityCard report={report} categories={adjusted} category={category} onCategory={onCategory} slot={slot} modelSlots={modelSlots}
      supplyView={<>{purchasePercent>0 && <p className="aw-supply-note" aria-live="polite">Доп. закупка из прогноза: <b>+{number(purchasePercent,2)}%</b> к обычному объёму ежедневно по всей сети. Расчётное покрытие дефицита за сутки: <b>{number(coverage*100,1)}%</b>. Закупка: <b>{number(balance.budget,2)} норм. ед.</b> · резерв сверх спроса: <b>{number(balance.reserve,2)} норм. ед.</b>. {complete && !purchaseReady && 'Для всего периода необходимо обновить API.'}</p>}<SupplyControls supplies={supplies} meanWait={waitingForPeriod?null:localImpact?.meanWait[slot]??null} profile={profile} recovery={validProfile}
        scope={scope} slot={slot} maxPairs={maxPairs} covered={covered} purchaseClosed={purchasePercent>0?purchaseClosed:undefined} supplyClosed={supplyClosed} reserve={reserve} carryIn={carryIn} waitingForPeriod={waitingForPeriod} onChange={rows=>setSupplySettings(scopeKey,rows)}/></>}
      forecastView={<div className="aw-forecast">
        <ShelfDay report={report} slot={slot} onChange={setSlot} baseline={baseline} scenario={scenario} purchase={compare?purchasedCurve:undefined} supplyOnly={supplyOnly} purchaseActive={purchasePercent>0} purchaseClosed={purchaseClosed} supplyClosed={supplyClosed} covered={covered} reserve={reserve} carryIn={carryIn} waitingForPeriod={waitingForPeriod} supplies={supplies} scope={scope} night={night}
          month={month} impact={localImpact} horizon={horizon} requestedHorizon={draft.days} requestedDate={targetDate} maxDays={maxDays} onPeriodChange={selectPeriod} monthError={monthly.error?.message ?? (complete && !purchaseReady ? 'Обновите API для учёта закупки на всём периоде.' : undefined)} retryMonth={()=>monthly.refetch()}/>
      </div>}/>
    {topTable}
  </div>;
}
