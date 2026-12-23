import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, CalendarDays, LayoutDashboard, ListChecks, Store, Boxes, ChartNoAxesCombined } from 'lucide-react';
import { AnalyticsLossFactorContext, AnalyticsQueryContext, useAnalytics } from '../api/client';
import { ReportContext, useReportData } from '../app/ReportContext';
import { useForecastSelection } from '../app/ForecastContext';
import { Button, Message, PageTitle, Skeleton, buttonClass } from '../components/ui';
import { AnalyticsHorizon } from '../features/analytics/AnalyticsHorizon';
import { AnalyticsHistory } from '../features/analytics/AnalyticsHistory';
import '../styles/analytics-workspace.css';
import { formatFull, number } from '../lib/format';
import { StoreDrawer, type StoreSelection } from '../features/stores/StoreDrawer';
import { purchaseCoverage } from '../features/analytics/purchaseScenario';
import { AnalyticsKpis } from '../features/analytics/AnalyticsKpis';
import { ObservedTable } from '../features/stores/ObservedTable';
import type { AnalyticsSnapshot } from '../api/types';
import Today from './Today';
import Risks from './Risks';
import Stores from './Stores';
import Products from './Products';

export default function Analytics() {
  const report = useReportData();
  const { targetDate, cutoff, forecastEnd, forecastStart, draft, purchasePercent } = useForecastSelection();
  const [requestedDays, setRequestedDays] = useState(draft.days);
  useEffect(() => {
    const timer = window.setTimeout(() => setRequestedDays(draft.days), 150);
    return () => window.clearTimeout(timer);
  }, [draft.days]);
  const scope = { horizon: requestedDays, threshold: draft.threshold ?? report.cost.threshold };
  const result = useAnalytics(report.run_id, scope);
  const data = result.data?.run_id === report.run_id ? result.data : undefined;
  // Пока новый срез загружается, оставляем предыдущий на экране с его датой.
  // Это также сохраняет ползунок под пальцем/курсором при перетаскивании.
  const displayedDate = data?.target_date ?? targetDate;
  const displayedScope = { ...scope, horizon: Math.round((Date.parse(displayedDate)-Date.parse(forecastStart))/864e5)+1 };
  return <>
    <PageTitle title="Аналитика" action={<Link to="/forecast" className={buttonClass('primary')}>Построить прогноз <ArrowUpRight size={16}/></Link>}/>
    <div className="space-y-6">
      <div className="pill-row">
        <span className="pill sky" title="Последняя дата, доступная обучению и калибровке"><CalendarDays size={15}/>Факт обучения · до {formatFull(cutoff)}</span>
        <span className="pill mint" title={'Выбранная дата сценария · максимум ' + formatFull(forecastEnd)}><CalendarDays size={15}/>Прогноз · {formatFull(targetDate)}</span>
      </div>
      {result.error ? <><AnalyticsHorizon/><Message title="Аналитика выбранной даты недоступна" action={<Button onClick={() => result.refetch()}>Повторить</Button>}>{result.error.message}</Message></>
        : !data ? <><AnalyticsHorizon/><Skeleton className="h-64"/></>
        : !data.dashboard ? <Message title="Требуется обновить API">Пересоберите сервис api вместе с фронтендом.</Message>
        : <AnalyticsQueryContext.Provider value={displayedScope}>
          <AnalyticsLossFactorContext.Provider value={1-purchaseCoverage(data.summary.demand,data.summary.lost_demand,purchasePercent)}>
          <ReportContext.Provider value={{ ...report, asof: displayedDate, target_date: displayedDate, summary: data.summary,
            day_curve: data.day_curve, cost: { ...report.cost, threshold: scope.threshold } }}>
            <AnalyticsContent key={report.run_id} data={data}/>
          </ReportContext.Provider>
          </AnalyticsLossFactorContext.Provider>
        </AnalyticsQueryContext.Provider>}
    </div>
  </>;
}

const sections = [
  ['next-cycle', 'Состояние сети', LayoutDashboard],
  ['positions', 'Все позиции', ListChecks],
  ['store-analytics', 'Магазины', Store],
  ['product-analytics', 'Товары', Boxes],
  ['history', 'История', ChartNoAxesCombined],
] as const;

function AnalyticsContent({ data }: { data: AnalyticsSnapshot }) {
  const report = useReportData();
  const {purchasePercent,setPurchasePercent} = useForecastSelection();
  const [category, setCategory] = useState<number | null>(null);
  const [selectedStore, setSelectedStore] = useState<StoreSelection>();
  const { hash, search } = useLocation();
  const active = sections.find(([id]) => '#' + id === hash)?.[0] ?? 'next-cycle';
  // Ссылки из карточек, старые маршруты и история браузера открывают нужный раздел.
  useEffect(() => {
    if (!hash || active === 'next-cycle') return;
    const id = requestAnimationFrame(() => document.getElementById('analytics-workspace')?.scrollIntoView?.({ block: 'start' }));
    return () => cancelAnimationFrame(id);
  }, [active, hash]);
  const s = data.summary;
  const factor=1-purchaseCoverage(s.demand,s.lost_demand,purchasePercent);
  useEffect(() => { setSelectedStore(undefined); }, [report.target_date]);
  return <section id="next-cycle" className="space-y-4">
    <div className="analysis-heading"><h2>Факт и прогноз на {formatFull(report.target_date)}</h2><span className="pill">Вся сеть</span></div>
    <AnalyticsKpis data={data} threshold={report.cost.threshold} purchasePercent={purchasePercent}/>
    {purchasePercent>0 && <div className="pill-row"><span className="pill mint">Доп. закупка: +{number(purchasePercent,2)}% · сценарий по всей сети</span><Button onClick={()=>setPurchasePercent(0)}>Сбросить доп. закупку</Button><p className="text-sm text-muted">Потери и наличие — пропорциональная оценка при своевременном ежедневном пополнении. Риск, предупреждения и факты — исходные. Фактические остатки и закупки неизвестны.</p></div>}
    {data.observed_pairs < s.pairs && <p className="text-sm text-muted">Факт за {formatFull(report.asof)} доступен для {number(data.observed_pairs)} из {number(s.pairs)} прогнозируемых позиций.</p>}
    <div id="analytics-workspace" className="analytics-workspace">
      <nav className="aw-nav" aria-label="Разделы аналитики">
        {sections.map(([id, label, Icon]) => {
          const params = new URLSearchParams(search);
          if (id !== 'positions') params.delete('pair');
          if (id !== 'store-analytics') params.delete('group_store');
          if (id !== 'product-analytics') params.delete('group_product');
          return <Link key={id} to={{ pathname: '/analytics', search: params.toString(), hash: '#' + id }}
            aria-current={active === id ? 'location' : undefined}>
            <Icon size={17} aria-hidden/><span>{label}</span>
          </Link>;
        })}
      </nav>
      {active !== 'next-cycle' && <AnalyticsHorizon displayedDate={report.target_date}/>}
      <div className="aw-content" key={active === 'next-cycle' ? active : active + report.target_date}>
        {active === 'next-cycle' && <Today categories={data.dashboard.categories} recovery={data.dashboard.recovery} category={category}
          onCategory={setCategory} topTable={<ObservedTable rows={factor===1?data.dashboard.stores:data.dashboard.stores.map(r=>({...r,lost_demand:r.lost_demand*factor}))} report={report} category={category} onOpen={setSelectedStore}/>}/>}
        {active === 'positions' && <section id="positions"><Risks/></section>}
        {active === 'store-analytics' && <section id="store-analytics"><Stores/></section>}
        {active === 'product-analytics' && <section id="product-analytics"><Products/></section>}
        {active === 'history' && <section id="history"><AnalyticsHistory/></section>}
      </div>
    </div>
    <StoreDrawer report={report} selected={selectedStore} onClose={() => setSelectedStore(undefined)}/>
  </section>;
}
