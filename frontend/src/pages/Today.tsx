import { ArrowUpRight, Boxes, Clock3, BellRing, TrendingDown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePredictions, useStores } from '../api/client';
import type { PredictionRow } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { RankList } from '../components/middle/RankList';
import { ForecastTitle, ShelfDay, SupplyRing } from '../components/middle/ShelfDay';
import { Message, Panel, Skeleton, Stats, buttonClass } from '../components/ui';
import { PairDrawer } from '../features/risks/PairDrawer';
import { RiskTable } from '../features/risks/RiskTable';
import { cityName, number, percent, slotTime } from '../lib/format';

export default function Today() {
  const report = useReportData();
  const { summary: s, cost, day_curve: curve } = report;
  const [slot, setSlot] = useState(() =>
    Math.max(
      0,
      curve.findIndex((p) => p.pairs >= s.expected_stockouts / 2),
    ),
  );
  const [open, setOpen] = useState<PredictionRow>();
  const list = usePredictions(report.run_id, {
    alerts_only: true,
    before_slot: slot,
    sort: 'lost_demand',
    limit: 8,
  });
  const stores = useStores(report.run_id);
  return (
    <>
      <ForecastTitle report={report} slot={slot} />
      <div className="space-y-5">
        <Stats
          items={[
            ['Всего позиций', number(s.pairs), 'Пары «магазин и товар»', Boxes, 'mint'],
            ['Предупреждения', number(s.alerts), 'Риск от ' + percent(cost.threshold, 1), BellRing, 'amber'],
            ['Часов без товара', number(s.expected_hours), 'По всем позициям за день', Clock3, 'sky'],
            [
              'Потери спроса',
              s.demand ? percent(s.lost_demand / s.demand, 1) : '—',
              number(s.lost_demand, 2) + ' из ' + number(s.demand, 2) + ' ед.',
              TrendingDown,
              'rose',
            ],
          ]}
        />
        <div className="analysis-grid">
          <ShelfDay report={report} slot={slot} onChange={setSlot} />
          <SupplyRing report={report} slot={slot} />
        </div>
        <Panel
          title={'В первую очередь к ' + slotTime(slot) + (slot >= 18 ? ' (+1 день)' : '')}
          note="До восьми предупреждений с наибольшими потерями спроса"
          action={
            <Link to={'/risks?alerts=1&before_slot=' + slot} className={buttonClass('primary')}>
              Открыть очередь <ArrowUpRight size={17} />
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
        <Panel
          title="Магазины с наибольшими потерями"
          note="Прогноз за весь цикл"
          action={
            <Link to="/stores" className={buttonClass()}>
              Все магазины <ArrowUpRight size={17} />
            </Link>
          }
        >
          {stores.error ? (
            <Message title="Магазины не загрузились">{stores.error.message}</Message>
          ) : stores.data ? (
            <RankList
              rows={stores.data}
              limit={6}
              idKey="store_id"
              name="Магазин"
              detail={(r) => cityName(r.city_id, report.labels.cities)}
            />
          ) : (
            <Skeleton className="h-64" />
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
