import { ArrowUpRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AvailabilityCategory } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { ShelfDay } from '../components/middle/ShelfDay';
import { AvailabilityCard } from '../features/analytics/AvailabilityCard';
import { buttonClass } from '../components/ui';
import { categoryName, number, slotTime } from '../lib/format';

export default function Today({ categories, category, onCategory, topTable }: {
  categories: AvailabilityCategory[]; category: number | null;
  onCategory: (id: number | null) => void; topTable: ReactNode;
}) {
  const report = useReportData();
  const [slot, setSlot] = useState(() => Math.min(15, report.day_curve.length - 1));
  const [mode, setMode] = useState<'fact' | 'forecast'>('fact');
  const selected = categories.find(c => c.category_id === category);
  const curve = selected ? report.day_curve.map((p, i) => ({ ...p, pairs: selected.forecast[i]?.[2] ?? 0 })) : report.day_curve;
  const query = new URLSearchParams({ alerts: '1', before_slot: String(slot), sort: 'lost_demand' });
  if (category !== null) query.set('category', String(category));
  const scope = selected ? categoryName(selected.category_id, report.labels.categories) : 'Вся сеть';
  return <div className="aw-network">
    <AvailabilityCard report={report} categories={categories} category={category} onCategory={onCategory}
      slot={slot} onSlot={setSlot} mode={mode} onMode={setMode}
      forecastView={<div className="aw-forecast">
        <ShelfDay report={{ ...report, day_curve: curve }} slot={slot}
          onChange={n => { setSlot(n); setMode('forecast'); }}/>
        <div className="aw-forecast-footer">
          <div className="num"><strong>{number(curve[slot]?.pairs)}</strong><span>ожидаемо к {slotTime(slot)}{slot >= 18 ? ' (+1 день)' : ''} · {scope}</span></div>
          <Link to={'/analytics?' + query.toString() + '#positions'} className={buttonClass('quiet')}>
            Предупреждения к {slotTime(slot)} <ArrowUpRight size={15}/>
          </Link>
        </div>
      </div>}/>
    {topTable}
  </div>;
}
