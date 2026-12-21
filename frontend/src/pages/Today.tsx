import { ArrowUpRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { usePredictions } from '../api/client';
import type { AvailabilityCategory, PredictionRow } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { ForecastTitle, ShelfDay } from '../components/middle/ShelfDay';
import { AvailabilityCard } from '../features/analytics/AvailabilityCard';
import { Message, Panel, Skeleton, buttonClass } from '../components/ui';
import { PairDrawer } from '../features/risks/PairDrawer';
import { RiskTable } from '../features/risks/RiskTable';
import { slotTime } from '../lib/format';

export default function Today({categories,category,onCategory,topTable}:{categories:AvailabilityCategory[];category:number|null;onCategory:(id:number|null)=>void;topTable:ReactNode}) {
  const report = useReportData();
  const { summary: s, day_curve: curve } = report;
  const [slot, setSlot] = useState(() =>
    Math.max(
      0,
      curve.findIndex((p) => p.pairs >= s.expected_stockouts / 2),
    ),
  );
  const [mode,setMode]=useState<'fact'|'forecast'>('fact');
  const [open, setOpen] = useState<PredictionRow>();
  const list = usePredictions(report.run_id, {
    alerts_only: true,
    before_slot: slot,
    sort: 'lost_demand',
    limit: 8,
  });

  return (
    <>
      <ForecastTitle report={report} slot={slot} />
      <div className="space-y-5">
        <div className="analysis-grid analytics-hour-grid">
          <ShelfDay report={report} slot={slot} onChange={n=>{setSlot(n);setMode('forecast');}} />
          <AvailabilityCard report={report} categories={categories} category={category} onCategory={onCategory} slot={slot} onSlot={setSlot} mode={mode} onMode={setMode}/>
        </div>
        {topTable}
        <Panel
          title={'В первую очередь к ' + slotTime(slot) + (slot >= 18 ? ' (+1 день)' : '')}
          note="До восьми предупреждений с наибольшими потерями спроса"
          action={
            <Link to={'/analytics?alerts=1&before_slot=' + slot + '#positions'} className={buttonClass('primary')}>
              Все предупреждения <ArrowUpRight size={17} />
            </Link>
          }
        >
          {list.error ? (
            <Message title="Список не загрузился">{list.error.message}</Message>
          ) : !list.data ? (
            <Skeleton className="h-80" />
          ) : list.data.rows.length ? (
            <RiskTable rows={list.data.rows} report={report} onOpen={setOpen} dim={list.isPlaceholderData} />
          ) : (
            <Message title="К этому часу предупреждений нет">Выберите более поздний час на графике.</Message>
          )}
        </Panel>
      </div>
      <PairDrawer
        report={report}
        store={open?.store_id}
        product={open?.product_id}
        onClose={() => setOpen(undefined)}
      />
    </>
  );
}
