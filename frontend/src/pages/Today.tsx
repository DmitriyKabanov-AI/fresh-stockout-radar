import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePredictions, useStores } from '../api/client';
import type { PredictionRow } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { RankList } from '../components/middle/RankList';
import { ShelfDay } from '../components/middle/ShelfDay';
import { Facts, Message, Panel, Skeleton, buttonClass, ripple } from '../components/ui';
import { PairDrawer } from '../features/risks/PairDrawer';
import { RiskTable } from '../features/risks/RiskTable';
import { cityName, formatDay, number, percent, slotTime } from '../lib/format';

export default function Today() {
  const report = useReportData();
  // Начинаем с часа, к которому наступит половина ожидаемых дефицитов.
  const [slot, setSlot] = useState(() =>
    report.day_curve.findIndex((p) => p.pairs >= report.summary.expected_stockouts / 2));
  const [open, setOpen] = useState<PredictionRow>();
  const list = usePredictions(report.run_id, { alerts_only: true, before_slot: slot, sort: 'lost_demand', limit: 8 });
  const stores = useStores(report.run_id);
  const { summary: s, cost } = report;
  return (
    <div className="space-y-6">
      <ShelfDay report={report} slot={slot} onChange={setSlot} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel title={`Заказать в первую очередь: закончатся до ${slotTime(slot)}`}
          note="Позиции выше порога риска, сначала с наибольшими потерями спроса."
          action={<Link to="/risks?alerts=1" onPointerDown={ripple} className={buttonClass('primary')}>Открыть очередь</Link>}>
          {list.error ? <Message title="Список не загрузился">{list.error.message}</Message>
            : !list.data ? <Skeleton className="h-80" />
            : list.data.rows.length ? <RiskTable rows={list.data.rows} report={report} onOpen={setOpen} dim={list.isPlaceholderData} />
            : <Message title={`До ${slotTime(slot)} предупреждений нет`}>Сдвиньте время вправо: основная часть дефицитов приходится на вечер.</Message>}
        </Panel>
        <Panel title="Итог цикла" note={`Поставка ${formatDay(report.target_date)}, 06:00`}>
          <Facts items={[
            ['Выше порога риска', `${number(s.alerts)} из ${number(s.pairs)}`, `порог ${percent(cost.threshold)}`],
            ['Ожидается дефицитов', number(s.expected_stockouts), 'сумма вероятностей'],
            ['Часов без товара', number(s.expected_hours), 'по всем позициям, 6:00–22:00'],
            ['Потери спроса', percent(s.lost_demand / Math.max(s.demand, 1e-9), 1), 'от прогноза на день'],
          ]} />
        </Panel>
      </div>
      <Panel title="Магазины с наибольшими потерями" action={<Link to="/stores" onPointerDown={ripple} className={buttonClass()}>Все магазины</Link>}>
        {stores.data ? <RankList rows={stores.data} limit={6} idKey="store_id" name="Магазин" detail={(r) => cityName(r.city_id, report.labels.cities)} /> : <Skeleton className="h-64" />}
      </Panel>
      <PairDrawer report={report} store={open?.store_id} product={open?.product_id} onClose={() => setOpen(undefined)} />
    </div>
  );
}
