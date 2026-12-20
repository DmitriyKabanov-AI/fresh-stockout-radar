import { ArrowUpRight, BarChart3, Boxes, CalendarDays, Database, Layers3, Radar, Store, Workflow } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useEda } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { PageTitle, Panel, Stats, buttonClass } from '../components/ui';
import { compact, formatFull, number } from '../lib/format';

const navigation = [
  { to:'/analytics', title:'Аналитика', Icon:BarChart3, copy:'Выявляйте дефицит по магазинам, категориям и товарам. Детализируйте предупреждения до отдельной позиции.', action:'Изучить сеть' },
  { to:'/forecast', title:'Прогноз', Icon:Radar, copy:'Выбирайте горизонт от 1 до 30 дней, товар и магазин. Оценивайте риск на дату и ожидаемое число дефицитов за период.', action:'Построить сценарий' },
  { to:'/models', title:'Данные по моделям', Icon:Layers3, copy:'Сравнивайте стоимость ошибок, ROC, Precision–Recall и калибровку. Изучайте обучение, параметры Spark и проверку SQL.', action:'Открыть ML-отчёт' },
];
export default function Overview() {
  const r = useReportData();
  const eda = useEda(r.run_id);
  const models = r.models.filter(x=>x.kind==='model');
  const champion = models.find(x=>x.key===r.champion);
  return <>
    <PageTitle title="Обзор" action={<span className="date-label"><CalendarDays size={16}/>Данные до {formatFull(r.asof)}</span>}>
      Fresh Stockout Radar · система поддержки решений по наличию скоропортящихся товаров.
    </PageTitle>
    <div className="space-y-5">
      <section className="overview-hero">
        <div><span className="pill mint"><Radar size={15}/>Мониторинг наличия</span>
          <h2>Предупреждаем дефицит до следующей поставки</h2>
          <p>История продаж и наличия помогает выявлять товары с риском исчезновения с полок, оценивать потери спроса и планировать проверку запасов. Выберите раздел для работы с данными.</p>
          <Link to="/analytics" className={buttonClass('primary')}>Перейти в аналитику <ArrowUpRight size={18}/></Link>
        </div>
        <div className="overview-meta">
          <div><span>Дата прогнозного цикла</span><strong>{formatFull(r.target_date)}</strong></div>
          <div><span>Набор данных</span><strong>{r.source==='demo'?'Синтетические данные':r.dataset}</strong></div>
          <div><span>Рабочая модель</span><strong>{champion?.name ?? r.champion}</strong></div>
          <div><span>Расчёт</span><code>{r.run_id.slice(0,12)}</code></div>
        </div>
      </section>
      <Stats items={[
        ['Дневные наблюдения',eda.data ? compact(eda.data.spark.quality.rows_valid) : '—','История набора данных',Database,'sky'],
        ['Магазины',number(r.summary.stores),'Города · '+number(r.summary.cities),Store,'mint'],
        ['Товары',number(r.summary.products),'Позиций в прогнозе · '+number(r.summary.pairs),Boxes,'amber'],
        ['Обученные модели',number(models.length),'Признаков · '+number(r.training.features),Layers3,'purple'],
      ]}/>
      <div className="overview-cards">{navigation.map(({to,title,Icon,copy,action})=>
        <Link to={to} key={to} className="panel overview-card">
          <span className="overview-icon"><Icon size={22}/></span><h2>{title}</h2><p>{copy}</p>
          <span className="overview-action">{action}<ArrowUpRight size={17}/></span>
        </Link>)}</div>
      <Panel title="Как устроен проект" action={<Workflow size={21} className="text-leaf"/>}>
        <div className="overview-flow">
          {[['FreshRetailNet-LT','Продажи и наличие по часам'],['Apache Spark','Очистка, признаки и история'],['ML','Вероятность и начало дефицита'],['ClickHouse','Прогнозы и фактическая история'],['FastAPI + React','Аналитика и сценарии']].map(([title,note])=><div key={title}><b>{title}</b><span>{note}</span></div>)}
        </div>
      </Panel>
    </div>
  </>;
}
