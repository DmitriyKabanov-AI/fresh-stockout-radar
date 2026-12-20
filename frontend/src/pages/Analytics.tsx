import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, BellRing, CalendarDays, Clock3, PackageCheck, TrendingDown } from 'lucide-react';
import { AnalyticsQueryContext, useAnalytics, useEda, usePredictions } from '../api/client';
import { ReportContext, useReportData } from '../app/ReportContext';
import { useForecastSelection } from '../app/ForecastContext';
import { Button, Message, PageTitle, Panel, Skeleton, Stats, buttonClass } from '../components/ui';
import { HourCurve, MonthlyChart } from '../features/monitoring/DatasetCharts';
import { formatFull, number, percent } from '../lib/format';
import { StoreDrawer, type StoreSelection } from '../features/stores/StoreDrawer';
import { ObservedTable } from '../features/stores/ObservedTable';
import type { AnalyticsSnapshot } from '../api/types';
import Today from './Today';
import Risks from './Risks';
import Stores from './Stores';
import Products from './Products';

export default function Analytics() {
  const report = useReportData();
  const { targetDate, cutoff, forecastEnd, draft } = useForecastSelection();
  const scope = { horizon: draft.days, threshold: draft.threshold ?? report.cost.threshold };
  const result = useAnalytics(report.run_id, scope);
  const data = result.data?.target_date === targetDate ? result.data : undefined;
  return <>
    <PageTitle title="Аналитика" action={<Link to="/forecast" className={buttonClass('primary')}>Построить прогноз <ArrowUpRight size={16}/></Link>}/>
    <div className="space-y-6">
      <div className="pill-row">
        <span className="pill sky" title="Последняя дата, доступная обучению и калибровке"><CalendarDays size={15}/>Факт обучения · до {formatFull(cutoff)}</span>
        <span className="pill mint" title={'Выбранная дата сценария · максимум ' + formatFull(forecastEnd)}><CalendarDays size={15}/>Прогноз · {formatFull(targetDate)}</span>
      </div>
      {result.error ? <Message title="Аналитика выбранной даты недоступна" action={<Button onClick={() => result.refetch()}>Повторить</Button>}>{result.error.message}</Message>
        : !data ? <Skeleton className="h-64"/>
        : <AnalyticsQueryContext.Provider value={scope}>
          <ReportContext.Provider value={{ ...report, asof: targetDate, target_date: targetDate, summary: data.summary,
            day_curve: data.day_curve, cost: { ...report.cost, threshold: scope.threshold } }}>
            <AnalyticsContent key={report.run_id + ':' + targetDate + ':' + scope.threshold} data={data}/>
          </ReportContext.Provider>
        </AnalyticsQueryContext.Provider>}
    </div>
  </>;
}

function AnalyticsContent({ data }: { data: AnalyticsSnapshot }) {
  // Локальный отчёт датирован выбранным днём. Исходный отчёт обучения не меняется.
  const report = useReportData();
  const eda = useEda(report.run_id);
  const snapshot = usePredictions(report.run_id,{limit:10, sort:'oos_today', descending:true, observed_only:true});
  const [selectedStore, setSelectedStore] = useState<StoreSelection>();
  const shot = !snapshot.isPlaceholderData && snapshot.data?.run_id === report.run_id ? snapshot.data : undefined;
  const { hash, search } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const id = requestAnimationFrame(()=>document.getElementById(hash.slice(1))?.scrollIntoView?.({block:'start'}));
    return ()=>cancelAnimationFrame(id);
  }, [hash, search]);
  const s = data.summary;
  return <>
      <div className="section-links" role="group" aria-label="Разделы аналитики">
        {[['next-cycle','Состояние сети'],['positions','Все позиции'],['store-analytics','Магазины'],['product-analytics','Товары'],['history','История']].map(([id, label])=><a href={'#'+id} key={id}>{label}</a>)}
      </div>
      <section id="next-cycle" className="space-y-4">
        <div className="analysis-heading"><h2>Факт и прогноз на {formatFull(report.target_date)}</h2><span className="pill">Вся сеть</span></div>
        <Stats items={[
          ['Факт дефицита',number(data.observed_stockouts),'Позиций из '+number(data.observed_pairs)+' · '+formatFull(report.asof),PackageCheck,'rose'],
          ['Часы без товара',number(data.observed_hours),'В часы торговли · '+formatFull(report.asof),Clock3,'sky'],
          ['Предупреждения',number(s.alerts),'Риск от '+percent(report.cost.threshold,1)+' · '+formatFull(report.target_date),BellRing,'amber'],
          ['Ожидаемые потери спроса',s.demand ? percent(s.lost_demand/s.demand,1):'—',formatFull(report.target_date)+' · '+number(s.lost_demand,2)+' норм. ед.',TrendingDown,'rose'],
        ]}/>
        {data.observed_pairs < s.pairs && <p className="text-sm text-muted">Факт за {formatFull(report.asof)} доступен для {number(data.observed_pairs)} из {number(s.pairs)} прогнозируемых позиций.</p>}
        <Panel title="Топ-10 · где дольше всего не было товара" note={'В часы торговли за ' + formatFull(report.asof)}>
          {snapshot.error ? <Message title="Фактическая сводка недоступна">{snapshot.error.message}</Message>
            : !shot ? <Skeleton className="h-64"/>
            : !data.observed_pairs ? <p className="text-sm text-muted">Фактические наблюдения за выбранную дату отсутствуют.</p>
            : <ObservedTable rows={shot.rows} report={report} onOpen={setSelectedStore}/>}
        </Panel>
        <StoreDrawer report={report} selected={selectedStore} onClose={() => setSelectedStore(undefined)}/>
        <Today/>
      </section>
      <section id="positions" className="space-y-3"><Risks/></section>
      <section id="store-analytics" className="space-y-3"><Stores/></section>
      <section id="product-analytics" className="space-y-3"><Products/></section>
      <section id="history" className="space-y-3">
        <div className="analysis-heading"><h2>Исторические закономерности</h2><span className="pill purple">История</span></div>
        {eda.error ? <Message title="История недоступна">{eda.error.message}</Message> : !eda.data ? <Skeleton className="h-60"/> :
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Наличие в течение суток" note="Доля пустых полок по часам от поставки в 06:00."><HourCurve eda={eda.data}/></Panel>
            <Panel title="Дефицит по месяцам" note="Доля дней с дефицитом в часы торговли."><MonthlyChart eda={eda.data}/></Panel>
          </div>}
      </section>
  </>;
}
