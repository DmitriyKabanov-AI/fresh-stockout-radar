import { useState, type ReactNode } from 'react';
import type { AvailabilityCategory } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { ShelfDay } from '../components/middle/ShelfDay';
import { AvailabilityCard } from '../features/analytics/AvailabilityCard';
import { SupplyControls } from '../features/analytics/SupplyControls';
import { applySupplyScenario, scenarioCurve, type Supply } from '../features/analytics/supplyScenario';
import { categoryName } from '../lib/format';

export default function Today({ categories, category, onCategory, topTable }: {
  categories: AvailabilityCategory[]; category: number | null;
  onCategory: (id: number | null) => void; topTable: ReactNode;
}) {
  const report = useReportData();
  const [chosenSlot, setSlot] = useState(() => Math.min(15, report.day_curve.length - 1));
  const slot = Math.max(0, Math.min(chosenSlot, report.day_curve.length - 1));
  const length=report.day_curve.length;
  const defaultQty=Math.round((report.day_curve[length-1]?.pairs ?? 0)*.10);
  const [settings,setSettings]=useState<Supply[]|null>(null);
  const supplies=(settings ?? [2,5,8,12].map(slot=>({slot,qty:defaultQty,enabled:false}))).filter(s=>s.slot<length);
  const adjusted=applySupplyScenario(categories,supplies);
  const pick=(data:AvailabilityCategory[])=>category==null?data:data.filter(c=>c.category_id===category);
  const baseline=scenarioCurve(pick(categories),length);
  const scenario=scenarioCurve(pick(adjusted),length);
  const scope=category==null?'Вся сеть':categoryName(category,report.labels.categories);
  return <div className="aw-network">
    <AvailabilityCard report={report} categories={adjusted} category={category} onCategory={onCategory} slot={slot}
      scenarioActive={supplies.some(s=>s.enabled)} supplyView={<SupplyControls supplies={supplies} slot={slot} maxPairs={report.summary.pairs} onChange={setSettings}/>}
      forecastView={<div className="aw-forecast">
        <ShelfDay report={report} slot={slot} onChange={setSlot} baseline={baseline} scenario={scenario} supplies={supplies} scope={scope}/>
      </div>}/>
    {topTable}
  </div>;
}
