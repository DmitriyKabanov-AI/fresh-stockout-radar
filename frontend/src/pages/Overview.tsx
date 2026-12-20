import { reportDates } from '../lib/reportDates';
import {
  ArrowRight, ArrowUpRight, BarChart3, Boxes, BrainCircuit, CalendarDays, Database, Download,
  Layers3, LayoutDashboard, Radar, Server, Shapes, Store, Workflow, Zap,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useEda } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { PageTitle, Panel, Stats, buttonClass } from '../components/ui';
import { compact, formatFull, number } from '../lib/format';

const navigation = [
  {
    to: '/analytics', title: 'Аналитика', Icon: BarChart3,
    copy: 'Выявляйте дефицит по магазинам, категориям и товарам. Детализируйте предупреждения до отдельной позиции.',
    action: 'Изучить сеть',
  },
  {
    to: '/forecast', title: 'Прогноз', Icon: Radar,
    copy: 'Выбирайте горизонт от 1 до 30 дней, товар и магазин. Оценивайте риск на дату и ожидаемое число дефицитов за период.',
    action: 'Построить сценарий',
  },
  {
    to: '/models', title: 'Данные по моделям', Icon: Layers3,
    copy: 'Сравнивайте стоимость ошибок, ROC, Precision–Recall и калибровку. Изучайте обучение, параметры Spark и проверку SQL.',
    action: 'Открыть ML-отчёт',
  },
];

const pipeline = [
  { title: 'Загрузка датасета', tech: 'Hugging Face', note: 'FreshRetailNet-LT · исходный Parquet', Icon: Download },
  { title: 'Подготовка данных', tech: 'Apache Spark', note: 'Очистка, почасовая история, признаки и метки', Icon: Zap },
  { title: 'Обучение и прогноз', tech: 'ML-модели', note: 'Калибровка, проверка и оценка риска дефицита', Icon: BrainCircuit },
  { title: 'Хранилище', tech: 'ClickHouse', note: 'Фактические продажи, наличие и прогнозы', Icon: Database },
  { title: 'Передача данных', tech: 'FastAPI', note: 'Запросы к данным, отчёты и сценарии', Icon: Server },
  { title: 'Интерфейс', tech: 'React', note: 'Аналитика, интерактивный прогноз и метрики ML', Icon: LayoutDashboard },
];

const dateRange = (start: string, end: string) => formatFull(start) + ' — ' + formatFull(end);

export default function Overview() {
  const r = useReportData();
  const eda = useEda(r.run_id);
  const models = r.models.filter(x => x.kind === 'model');
  const champion = models.find(x => x.key === r.champion);
  const spark = eda.data?.spark;
  const dates = reportDates(r);
  const categories = new Set(r.categories).size;
  const historicalCategories = eda.data
    ? new Set(eda.data.profile.categories.map(c => c.first_category_id)).size
    : undefined;

  return (
    <>
      <PageTitle title="Обзор" action={<span className="date-label"><CalendarDays size={16}/>Обучение до {formatFull(dates.cutoff)}</span>}>
        Fresh Stockout Radar · система поддержки решений по наличию скоропортящихся товаров.
      </PageTitle>
      <div className="space-y-5">
        <section className="overview-hero">
          <div>
            <span className="pill mint"><Radar size={15}/>Мониторинг наличия</span>
            <h2>Предупреждаем дефицит до следующей поставки</h2>
            <p>История продаж и наличия помогает выявлять товары с риском исчезновения с полок, оценивать потери спроса и планировать проверку запасов. Выберите раздел для работы с данными.</p>
            <Link to="/analytics" className={buttonClass('primary')}>Перейти в аналитику <ArrowUpRight size={18}/></Link>
          </div>
          <div className="overview-meta">
            <div className="overview-period">
              <span>Период обучения и калибровки</span>
              <strong>{dateRange(dates.trainingStart, dates.cutoff)}</strong>
            </div>
            <div className="overview-forecast-period">
              <span>Период прогноза · {dates.maxDays} дней</span>
              <strong>{dateRange(dates.forecastStart, dates.forecastEnd)}</strong>
            </div>
            <div><span>Набор данных</span><strong>{r.source === 'demo' ? 'Синтетические данные' : r.dataset}</strong></div>
            <div><span>Рабочая модель</span><strong>{champion?.name ?? r.champion}</strong></div>
            <div><span>Расчёт</span><code>{r.run_id.slice(0, 12)}</code></div>
          </div>
        </section>

        <div className="overview-stats">
          <Stats items={[
            ['Дневные наблюдения', spark ? compact(spark.quality.rows_valid) : '—', 'История набора данных', Database, 'sky'],
            ['Магазины', number(r.summary.stores), 'Города · ' + number(r.summary.cities), Store, 'mint'],
            ['Товары', number(r.summary.products), 'Позиций в прогнозе · ' + number(r.summary.pairs), Boxes, 'amber'],
            ['Категории', number(categories), historicalCategories === undefined ? 'В прогнозе' : 'В прогнозе · в истории ' + number(historicalCategories), Shapes, 'rose'],
            ['Обученные модели', number(models.length), 'Признаков · ' + number(r.training.features), Layers3, 'purple'],
          ]}/>
        </div>

        <div className="overview-cards">
          {navigation.map(({ to, title, Icon, copy, action }) => (
            <Link to={to} key={to} className="panel overview-card">
              <span className="overview-icon"><Icon size={22}/></span><h2>{title}</h2><p>{copy}</p>
              <span className="overview-action">{action}<ArrowUpRight size={17}/></span>
            </Link>
          ))}
        </div>

        <Panel title="Как устроен проект" action={<Workflow size={21} className="text-leaf" aria-hidden/>}>
          <ol className="overview-flow" aria-label="Этапы работы проекта" role="list">
            {pipeline.map(({ title, tech, note, Icon }, i) => (
              <li key={tech}>
                <span className="overview-flow-icon"><Icon size={19} strokeWidth={1.8} aria-hidden/></span>
                <div className="overview-flow-copy">
                  <b>{title}</b>
                  <span className="overview-flow-tech">{tech}</span>
                  <span className="overview-flow-note">{note}</span>
                </div>
                {i < pipeline.length - 1 && <ArrowRight className="overview-flow-arrow" size={19} strokeWidth={1.8} aria-hidden/>}
              </li>
            ))}
          </ol>
        </Panel>
      </div>
    </>
  );
}
