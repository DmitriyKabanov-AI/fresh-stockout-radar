import { useState, type ReactNode } from 'react';
import type { AvailabilityCategory, RecoveryProfile } from '../api/types';
import { useAnalyticsParams, useAvailabilityMonth } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { useForecastSelection } from '../app/ForecastContext';
import { ShelfDay } from '../components/middle/ShelfDay';
import { AvailabilityCard } from '../features/analytics/AvailabilityCard';
import { SupplyControls } from '../features/analytics/SupplyControls';
import { applySupplyScenario, scenarioCurve, extendForecastCycle, nightCoverage, CYCLE_SLOTS, SUPPLY_SLOTS, type Supply } from '../features/analytics/supplyScenario';
import { categoryName } from '../lib/format';

export default function Today({ categories, recovery, category, onCategory, topTable }: {
  categories: AvailabilityCategory[]; recovery?:RecoveryProfile|null; category: number | null;
  onCategory: (id: number | null) => void; topTable: ReactNode;
}) {
  const report = useReportData();
  const horizon = useAnalyticsParams().horizon ?? 1;
  const {draft, patch, maxDays, targetDate} = useForecastSelection();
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
  const [settings,setSettings]=useState<Record<string,Supply[]>>({});
  // Четыре фиксированных сценарных окна; историческая статистика
  // берётся именно для соответствующего часа, а не для соседних часов.
  const typical=SUPPLY_SLOTS.map(slot=>profile?.hours.find(h=>h.slot===slot));
  const selected=category==null?categories:categories.filter(c=>c.category_id===category);
  const night=nightCoverage(selected,validProfile);
  const all=extendForecastCycle(categories,validProfile);
  const scoped=category==null?all:all.filter(c=>c.category_id===category);
  const maxPairs=Math.round(scoped.reduce((n,c)=>n+c.fact.reduce((a,b)=>a+b,0),0));
  const supplies=SUPPLY_SLOTS.map((slot,i)=>{
    const saved=settings[scopeKey]?.find(s=>s.slot===slot);
    const h=typical[i];
    return {slot,qty:Math.min(maxPairs,saved?.qty??(h&&h.observed>0?Math.round(h.mean_restored):0)),enabled:saved?.enabled??false};
  });
  const changed=applySupplyScenario(scoped,supplies);
  const changedByCategory=new Map(changed.map(c=>[c.category_id,c]));
  const adjusted=all.map(c=>changedByCategory.get(c.category_id)??c);
  // Кривая наличия использует тот же зелёный сегмент, что и кольцо.
  const baseline=scenarioCurve(scoped,length,0), scenario=scenarioCurve(changed,length,0);
  const deficit=scenarioCurve(scoped,length), remaining=scenarioCurve(changed,length);
  const covered=Math.max(0,Math.round(deficit[slot]??0)-Math.round(remaining[slot]??0));
  // У каждого дня собственный ML-прогноз и независимый суточный резерв.
  // Горизонт выбирает только маркер и детальный срез, а не длину графика.
  const month = monthly.data?.days.map(day=>{
    const rows = extendForecastCycle(day.categories,validProfile).filter(c=>category==null||c.category_id===category);
    const pairs = Math.round(rows.reduce((n,c)=>n+c.fact.reduce((a,b)=>a+b,0),0));
    const daySupplies = supplies.map(s=>({...s,qty:Math.min(pairs,s.qty)}));
    return {
      horizon:day.horizon, targetDate:day.target_date,
      baseline:scenarioCurve(rows,length,0),
      scenario:scenarioCurve(applySupplyScenario(rows,daySupplies),length,0),
    };
  });
  return <div className="aw-network">
    <AvailabilityCard report={report} categories={adjusted} category={category} onCategory={onCategory} slot={slot} modelSlots={modelSlots} night={night}
      scenarioActive={supplies.some(s=>s.enabled)} supplyView={<SupplyControls supplies={supplies} typical={typical} profile={profile} recovery={validProfile}
        scope={scope} slot={slot} maxPairs={maxPairs} covered={covered} onChange={rows=>setSettings(s=>({...s,[scopeKey]:rows}))}/>}
      forecastView={<div className="aw-forecast">
        <ShelfDay report={report} slot={slot} onChange={setSlot} baseline={baseline} scenario={scenario} covered={covered} supplies={supplies} scope={scope} night={night}
          month={month} horizon={horizon} requestedHorizon={draft.days} requestedDate={targetDate} maxDays={maxDays} onPeriodChange={selectPeriod} monthError={monthly.error?.message} retryMonth={()=>monthly.refetch()}/>
      </div>}/>
    {topTable}
  </div>;
}
