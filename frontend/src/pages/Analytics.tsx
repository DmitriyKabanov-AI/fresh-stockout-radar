import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, BellRing, CalendarDays, Clock3, PackageCheck, TrendingDown } from 'lucide-react';
import { useEda, usePredictions } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { useForecastSelection } from '../app/ForecastContext';
import { Message, PageTitle, Panel, Skeleton, Stats, buttonClass } from '../components/ui';
import { HourCurve, MonthlyChart } from '../features/monitoring/DatasetCharts';
import { cityName, categoryName, formatFull, number, percent } from '../lib/format';
import Today from './Today';
import Risks from './Risks';
import Stores from './Stores';
import Products from './Products';

export default function Analytics() {
  const report = useReportData();
  const { targetDate } = useForecastSelection();
  const eda = useEda(report.run_id);
  const snapshot = usePredictions(report.run_id,{limit:3, sort:'oos_today', observed_only:true});
  const { hash, search } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const id = requestAnimationFrame(()=>document.getElementById(hash.slice(1))?.scrollIntoView?.({block:'start'}));
    return ()=>cancelAnimationFrame(id);
  }, [hash, search]);
  const s = report.summary;
  return <>
    <PageTitle title="Аналитика" action={<Link to="/forecast" className={buttonClass('primary')}>Построить прогноз <ArrowUpRight size={16}/></Link>}>
      Факт за {formatFull(report.asof)} и предупреждения на {formatFull(report.target_date)}. В шапке — выбранная дата сценария.
    </PageTitle>
    <div className="space-y-6">
      <div className="pill-row">
        <span className="pill sky"><CalendarDays size={15}/>Факт обучения · до {formatFull(report.splits.train.end)}</span>
        <span className="pill mint" title="Выбранная дата сценария на вкладке «Прогноз»"><CalendarDays size={15}/>Прогноз · {formatFull(targetDate)}</span>
      </div>
      <div className="section-links" role="group" aria-label="Разделы аналитики">
        {[['next-cycle','Состояние сети'],['positions','Все позиции'],['store-analytics','Магазины'],['product-analytics','Товары'],['history','История']].map(([id, label])=><a href={'#'+id} key={id}>{label}</a>)}
      </div>
      <section id="next-cycle" className="space-y-4">
        <div className="analysis-heading"><h2>Последние наблюдения и следующий цикл</h2><span className="pill">Вся сеть</span></div>
        <Stats items={[
          ['Факт дефицита',number(snapshot.data?.observed_stockouts),'Позиций из '+number(s.pairs)+' · '+formatFull(report.asof),PackageCheck,'rose'],
          ['Часы без товара',number(snapshot.data?.observed_hours),'В часы торговли · '+formatFull(report.asof),Clock3,'sky'],
          ['Предупреждения',number(s.alerts),'Риск от '+percent(report.cost.threshold,1)+' · следующий цикл',BellRing,'amber'],
          ['Ожидаемые потери спроса',s.demand ? percent(s.lost_demand/s.demand,1):'—','Следующий цикл · '+number(s.lost_demand,2)+' норм. ед.',TrendingDown,'rose'],
        ]}/>
        <Panel title="Где дольше всего не было товара" note={'В часы торговли за ' + formatFull(report.asof)}
          action={<Link className="text-leaf font-medium text-sm inline-flex items-center gap-2" to="/analytics?observed=1&sort=oos_today#positions">Показать позиции с фактическим дефицитом <ArrowUpRight size={16}/></Link>}>
          {snapshot.data ? snapshot.data.rows.length ?
            <div className="observed-leaders">{snapshot.data.rows.map(r=>
              <Link key={r.store_id+'-'+r.product_id} to={'/analytics?store='+r.store_id+'&product='+r.product_id+'#positions'}>
                <div><b>Магазин {r.store_id} · товар {r.product_id}</b>
                  <small>{cityName(r.city_id,report.labels.cities)} · {categoryName(r.first_category_id,report.labels.categories)}</small>
                </div>
                <strong>{number(r.oos_today)} ч</strong>
              </Link>)}</div> : <p className="text-muted text-sm">За последний день дефицит не зафиксирован.</p>
            : !snapshot.error && <Skeleton className="h-16"/>}
        </Panel>
        {snapshot.error && <Message title="Фактическая сводка недоступна">{snapshot.error.message}</Message>}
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
    </div>
  </>;
}
