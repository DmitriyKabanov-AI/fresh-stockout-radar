import { useState, type ReactNode } from 'react';
import type { AvailabilityCategory } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { ShelfDay } from '../components/middle/ShelfDay';
import { AvailabilityCard } from '../features/analytics/AvailabilityCard';
import { categoryName, number, slotTime } from '../lib/format';

export default function Today({ categories, category, onCategory, topTable }: {
  categories: AvailabilityCategory[]; category: number | null;
  onCategory: (id: number | null) => void; topTable: ReactNode;
}) {
  const report = useReportData();
  const [chosenSlot, setSlot] = useState(() => Math.min(15, report.day_curve.length - 1));
  const slot = Math.max(0, Math.min(chosenSlot, report.day_curve.length - 1));
  const selected = categories.find(c => c.category_id === category);
  const curve = selected ? report.day_curve.map((p, i) => ({ ...p, pairs: selected.forecast[i]?.[2] ?? 0 })) : report.day_curve;
  const scope = selected ? categoryName(selected.category_id, report.labels.categories) : 'Вся сеть';
  return <div className="aw-network">
    <AvailabilityCard report={report} categories={categories} category={category} onCategory={onCategory} slot={slot}
      forecastView={<div className="aw-forecast">
        <ShelfDay report={{ ...report, day_curve: curve }} slot={slot}
          onChange={setSlot}/>
        <div className="aw-forecast-footer">
          <div className="num"><strong>{number(curve[slot]?.pairs)}</strong><span>ожидаемо к {slotTime(slot)}{slot >= 18 ? ' (+1 день)' : ''} · {scope}</span></div>
        </div>
      </div>}/>
    {topTable}
  </div>;
}
