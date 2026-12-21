import { useState, type ReactNode } from 'react';
import type { AvailabilityCategory, RecoveryProfile } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { ShelfDay } from '../components/middle/ShelfDay';
import { AvailabilityCard } from '../features/analytics/AvailabilityCard';
import { SupplyControls } from '../features/analytics/SupplyControls';
import { applySupplyScenario, scenarioCurve, type Supply } from '../features/analytics/supplyScenario';
import { categoryName } from '../lib/format';

export default function Today({ categories, recovery, category, onCategory, topTable }: {
  categories: AvailabilityCategory[]; recovery?:RecoveryProfile|null; category: number | null;
  onCategory: (id: number | null) => void; topTable: ReactNode;
}) {
  const report = useReportData();
  const [chosenSlot, setSlot] = useState(() => Math.min(15, report.day_curve.length - 1));
  const slot = Math.max(0, Math.min(chosenSlot, report.day_curve.length - 1));
  const length=report.day_curve.length;
  const validProfile=recovery?.run_id===report.run_id?recovery:null;
  const profile=category==null?validProfile?.network:validProfile?.categories.find(c=>c.id===category);
  const scope=category==null?'Вся сеть':categoryName(category,report.labels.categories);
  const scopeKey=String(category??'network');
  const [settings,setSettings]=useState<Record<string,Supply[]>>({});
  // Только реально наблюдавшиеся переходы. Четыре наиболее частых часа,
  // показанные в хронологическом порядке; если их меньше — без заполнителей.
  const typical=(profile?.hours??[]).filter(h=>h.restored>0&&h.slot<length)
    .sort((a,b)=>b.mean_restored-a.mean_restored||a.slot-b.slot).slice(0,4).sort((a,b)=>a.slot-b.slot);
  const pick=(data:AvailabilityCategory[])=>category==null?data:data.filter(c=>c.category_id===category);
  const scoped=pick(categories);
  const maxPairs=Math.round(scoped.reduce((n,c)=>n+c.fact.reduce((a,b)=>a+b,0),0));
  const supplies=typical.map(h=>{
    const saved=settings[scopeKey]?.find(s=>s.slot===h.slot);
    return {slot:h.slot,qty:Math.min(maxPairs,saved?.qty??Math.round(h.mean_restored)),enabled:saved?.enabled??false};
  });
  const changed=applySupplyScenario(scoped,supplies);
  const changedByCategory=new Map(changed.map(c=>[c.category_id,c]));
  const adjusted=categories.map(c=>changedByCategory.get(c.category_id)??c);
  const baseline=scenarioCurve(scoped,length), scenario=scenarioCurve(changed,length);
  return <div className="aw-network">
    <AvailabilityCard report={report} categories={adjusted} category={category} onCategory={onCategory} slot={slot}
      scenarioActive={supplies.some(s=>s.enabled)} supplyView={<SupplyControls supplies={supplies} typical={typical} profile={profile} recovery={validProfile}
        scope={scope} slot={slot} maxPairs={maxPairs} covered={Math.max(0,(baseline[slot]??0)-(scenario[slot]??0))} onChange={rows=>setSettings(s=>({...s,[scopeKey]:rows}))}/>}
      forecastView={<div className="aw-forecast">
        <ShelfDay report={report} slot={slot} onChange={setSlot} baseline={baseline} scenario={scenario} supplies={supplies} scope={scope}/>
      </div>}/>
    {topTable}
  </div>;
}
