import { useCallback, useState } from 'react';
import { Procurement } from '../features/forecast/Procurement';
import { useProcurement } from '../features/forecast/procurement';
import '../features/forecast/forecast.css';
import { CalendarDays, ChartNoAxesCombined, ChevronRight, Clock3, Filter, Layers3, Play, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useProducts, useScenario, useStores } from '../api/client';
import type { ScenarioGroup, ScenarioQuery, ScenarioResult } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { useForecastSelection } from '../app/ForecastContext';
import { Chart, axis } from '../components/middle/Chart';
import { Button, Field, Message, PageTitle, Panel, Skeleton, Stats } from '../components/ui';
import { CsvButton } from '../features/monitoring/ReportTools';
import { categoryName, cityName, formatFull, formatShort, number, percent } from '../lib/format';
import type { ChartColors } from '../lib/theme';

const groups: { key: ScenarioGroup; label: string }[] = [
  { key: 'product', label: 'Товары' }, { key: 'category', label: 'Категории' }, { key: 'store', label: 'Магазины' },
];
type Group = ScenarioResult['groups'][number];
function ScenarioChart({ result }: { result: ScenarioResult }) {
  const option = useCallback((c: ChartColors) => ({
    grid: { left: 10, right: 15, top: 35, bottom: 10, containLabel: true },
    legend: { top: 0, left: 0, textStyle: { color: c.muted }, icon: 'roundRect', itemHeight: 5 },
    xAxis: axis(c, { type: 'category', data: result.daily.map(d => formatShort(d.date)), boundaryGap: result.days === 1, splitLine: { show: false } }),
    yAxis: axis(c, { type: 'value', min: 0, max: Math.max(1, result.summary.pairs) }),
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => number(v, 1) },
    series: [
      { type: 'line', name: 'Ожидание дефицита', symbol: 'circle', showSymbol: result.days <= 7, symbolSize: 6,
        data: result.daily.map(d => d.expected), lineStyle: { width: 3, color: c.series[0] },
        itemStyle: { color: c.series[0] }, areaStyle: { color: c.series[0], opacity: .11 } },
      ...(result.method === 'direct_ml' ? [
        { type:'line', name:'Факт', data:result.daily.map(d=>d.actual ?? null), symbol:'circle', symbolSize:4, lineStyle:{width:2,color:c.series[3]},itemStyle:{color:c.series[3]} },
        { type:'line', name:'Прогноз по известному факту', data:result.daily.map(d=>d.matched_expected ?? null), symbol:'none', lineStyle:{width:2,type:'dashed',color:c.series[2]},itemStyle:{color:c.series[2]} },
      ] : []),
      { type: 'bar', name: 'Выше порога', data: result.daily.map(d => d.alerts), barMaxWidth: 24,
        itemStyle: { color: c.series[1], opacity: .58, borderRadius: [4,4,0,0] } },
    ],
  }), [result]);
  return <Chart label="Прогноз дефицита и предупреждений по дням" option={option} height={282} />;
}

export default function Forecast() {
  const report = useReportData();
  const { initial, draft, query, patch, run: apply, targetDate, cutoff, forecastStart, forecastEnd, maxDays } = useForecastSelection();
  const [sort, setSort] = useState<'expected' | 'mean_risk' | 'expected_pair_days' | 'alerts'>('expected');
  const [onlyRisk, setOnlyRisk] = useState(false);
  const [limit, setLimit] = useState(20);
  const [reserve,setReserve]=useState(0);
  const [confirmed,setConfirmed]=useState<Record<string,number>>({});
  const stores = useStores(report.run_id, draft.city);
  const products = useProducts(report.run_id, draft.category);
  const scenario = useScenario(report.run_id, query);
  const result = scenario.data;
  const procurement = useProcurement(report.run_id, query, result);
  const dirty = JSON.stringify(draft) !== JSON.stringify(query);
  const select = (s: string) => s === '' ? undefined : Number(s);
  const run = (q: ScenarioQuery) => { apply(q); setLimit(20); };
  const name = (g: Group) => result?.group_by === 'category' ? categoryName(g.id, report.labels.categories)
    : result?.group_by === 'store' ? 'Магазин ' + g.id : 'Товар ' + g.id;
  const ranked = (result?.groups ?? []).filter(g => !onlyRisk || g.alerts > 0)
    .sort((a,b) => (b[sort] ?? -1) - (a[sort] ?? -1) || a.id - b.id);
  const leader = result?.groups.filter(g => g.pairs > 0).sort((a,b) => (b.mean_risk ?? 0) - (a.mean_risk ?? 0))[0];
  const drill = (g: Group) => {
    if (!result) return;
    const next = { ...query };
    if (result.group_by === 'category') { next.category = g.id; next.product = undefined; next.group_by = 'product'; }
    if (result.group_by === 'product') { next.product = g.id; next.group_by = 'store'; }
    if (result.group_by === 'store') { next.store = g.id; next.group_by = 'product'; }
    run(next);
  };
  const link = (g: Group) => {
    const p = new URLSearchParams();
    Object.entries(query).forEach(([k,v]) => { if (['city','category','store','product'].includes(k) && v != null) p.set(k,String(v)); });
    if (result) p.set(result.group_by, String(g.id));
    return '/analytics?' + p + '#positions';
  };
  return <div className="forecast-planning">
    <PageTitle title="Прогноз" action={<span className="date-label"><CalendarDays size={16}/>Обучение до {formatFull(cutoff)}</span>}>
      Прогноз дефицита и план закупок на выбранную дату.
    </PageTitle>
    <nav className="fp-nav" aria-label="Разделы прогноза">
      <a href="#forecast-settings">Настройки</a><a href="#forecast-orders">План закупок</a><a href="#forecast-trend">Динамика</a><a href="#forecast-validation">Проверка модели</a>
    </nav>
    <div className="space-y-5">
      <Panel id="forecast-settings" title="Настройки сценария" note="Выберите дату поставки и ассортимент. Горизонт определяет период сравнения с фактом.">
        {/* Точный порог модели может не совпадать с шагом ползунка 0,01.
            Значения управляются range/select, не блокируем расчёт из-за stepMismatch. */}
        <form noValidate onSubmit={e => { e.preventDefault(); run(draft); }} className="space-y-4">
          <div className="scenario-period">
            <div>
              <span className="caption block mb-2">Горизонт</span>
              <div className="switches horizon" role="group" aria-label="Горизонт прогноза">
                {[[1, 'День'], [7, 'Неделя'], [maxDays, 'Месяц']] .map(([d,n]) =>
                  <button key={d} type="button" aria-pressed={draft.days === d} disabled={Number(d) > maxDays} onClick={() => run({...draft, days: Number(d)})}>{n}</button>)}
              </div>
            </div>
            <Field label={'Дней от даты данных · ' + draft.days}>
              <input className="plain-range" type="range" aria-label="Дней до прогноза" min="1" max={maxDays} value={draft.days}
                onChange={e => patch({ days: Number(e.target.value) })}/>
            </Field>
            <div className="scenario-date">
              <span>Выбранная дата</span>
              <strong>{formatFull(targetDate)}</strong>
              <span className="mt-1">Доступно: {formatShort(forecastStart)}–{formatFull(forecastEnd)}</span>
            </div>
          </div>
          <div className="scenario-fields">
            <Field label="Город"><select className="field" value={draft.city ?? ''} onChange={e => patch({city:select(e.target.value),store:undefined})}>
              <option value="">Все города</option>{report.cities.map(id => <option value={id} key={id}>{cityName(id,report.labels.cities)}</option>)}
            </select></Field>
            <Field label="Магазин"><select className="field" disabled={stores.isFetching || !!stores.error} value={draft.store ?? ''} onChange={e => patch({store:select(e.target.value)})}>
              <option value="">Все магазины</option>{(stores.data ?? []).slice().sort((a,b)=>(a.store_id ?? 0)-(b.store_id ?? 0)).map(r => <option value={r.store_id} key={r.store_id}>Магазин {r.store_id}</option>)}
            </select></Field>
            <Field label="Категория"><select className="field" value={draft.category ?? ''} onChange={e => patch({category: select(e.target.value), product: undefined})}>
              <option value="">Все категории</option>{report.categories.map(id => <option key={id} value={id}>{categoryName(id,report.labels.categories)}</option>)}
            </select></Field>
            <Field label="Товар"><select className="field" disabled={products.isFetching || !!products.error} value={draft.product ?? ''} onChange={e => patch({product: select(e.target.value)})}>
              <option value="">Все товары</option>{(products.data ?? []).slice().sort((a,b)=>(a.product_id ?? 0)-(b.product_id ?? 0)).map(r => <option key={r.product_id} value={r.product_id}>Товар {r.product_id}</option>)}
            </select></Field>
            <Field label="Группировка"><select className="field" value={draft.group_by} onChange={e => patch({group_by: e.target.value as ScenarioGroup})}>
              {groups.map(g => <option value={g.key} key={g.key}>{g.label}</option>)}
            </select></Field>
            <Field label={'Порог предупреждения · ' + percent(draft.threshold,1)}>
              <input className="plain-range h-10" aria-label="Порог предупреждения" type="range" min="0" max="1" step=".001"
                value={draft.threshold} onChange={e => patch({threshold:Number(e.target.value)})}/>
            </Field>
          </div>
          <div className="flex flex-wrap gap-3 justify-between items-center pt-3 border-t border-line">
            <p className="text-sm text-muted">{dirty ? 'Настройки изменены. Рассчитайте сценарий.' : 'Порог управляет предупреждениями. Вероятности остаются прежними.'}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => {run(initial); setSort("expected"); setOnlyRisk(false); setReserve(0); setConfirmed({});}}><Filter size={15}/>Сбросить</Button>
              <Button type="submit" variant="primary" disabled={scenario.isFetching && !dirty}><Play size={16}/>Рассчитать</Button>
            </div>
          </div>
        </form>
        {(stores.error || products.error) && <p className="text-sm text-beet mt-2">Не удалось получить справочник товаров или магазинов.</p>}
      </Panel>
      {scenario.error ? <Message title="Прогноз не рассчитан" action={<Button onClick={() => scenario.refetch()}>Повторить</Button>}>{scenario.error.message}</Message>
        : !result ? <Skeleton className="h-80"/> : <>
        <div className="scenario-status">
          <div><span className="caption">Результат сценария</span><h2>{formatFull(result.target_date)}</h2>
            <p>Период {formatShort(forecastStart)}–{formatShort(result.target_date)} · порог {percent(result.threshold,1)}</p>
            {dirty && <p className="text-beet">Показан предыдущий расчёт. Примените новые настройки.</p>}
            <p>{query.city != null ? cityName(query.city,report.labels.cities) : 'Все города'} · {query.category != null ? categoryName(query.category,report.labels.categories) : 'Все категории'}{query.store != null ? ' · Магазин '+query.store : ''}{query.product != null ? ' · Товар '+query.product : ''}</p>
          </div>
          <span className={'pill '+(result.method !== 'weekday_scenario' ? 'mint' : 'amber')}>{result.method === 'direct_ml' ? 'ML · закрытый месяц' : result.method === 'ml' ? 'ML · следующий цикл' : 'Статистический сценарий'}</span>
        </div>
        {!result.summary.pairs ? <Message title="Нет позиций для прогноза">Измените фильтры или сократите горизонт. Для длительного сценария необходимо не менее {result.min_history} завершённых циклов истории.</Message> :
        <>
          {result.method === 'direct_ml' ? (
            procurement.error ? <Message title="План закупок не загружен" action={<Button onClick={()=>procurement.refetch()}>Повторить</Button>}>{procurement.error.message}</Message>
            : procurement.data ? <Procurement key={report.run_id+':'+result.target_date} rows={procurement.data} report={report} result={result} reserve={reserve} setReserve={setReserve} confirmed={confirmed} setConfirmed={setConfirmed}/>
            : <Panel title="План закупок"><Skeleton className="h-52"/></Panel>
          ) : <Message title="План закупок недоступен">Для объёмов пополнения необходим сохранённый прогноз спроса на выбранные сутки.</Message>}
          <Stats items={[
            ['Позиции в расчёте',number(result.summary.pairs),'Из '+number(result.summary.total)+' выбранных',Layers3,'sky'],
            ['Ожидается без товара',number(result.summary.expected,1),'Позиций на выбранную дату',ChartNoAxesCombined,'rose'],
            ['Предупреждения',number(result.summary.alerts),'На выбранную дату',TriangleAlert,'amber'],
            ['Позиции × дни',number(result.summary.expected_pair_days,1),'Ожидаемые случаи дефицита за период',Clock3,'mint'],
          ]}/>
          {leader && <div className="scenario-leader">
            <div><span className="caption">Наибольший средний риск · {formatFull(result.target_date)}</span>
              <h3>{name(leader)} · {percent(leader.mean_risk,1)}</h3>
              <p>Позиций в расчёте — {number(leader.pairs)}. Выше порога — {number(leader.alerts)}.</p>
            </div>
            <Button onClick={()=>drill(leader)}>{result.group_by==='product'?'По магазинам':'По товарам'} <ChevronRight size={16}/></Button>
          </div>}
          <Panel id="forecast-trend" title="Динамика по дням" note="Количество пар «магазин и товар» с ожидаемым дефицитом и число предупреждений.">
            {result.summary.pairs < result.summary.total && <p className="pill amber mb-3">Исключено {number(result.summary.total-result.summary.pairs)} позиций с короткой историей</p>}
            {(result.days > 1 || result.method === 'direct_ml') ? <ScenarioChart result={result}/> : <div className="scenario-one">
              <div style={{width: 100*result.summary.expected/result.summary.pairs+'%'}}/><span>{percent(result.summary.expected/result.summary.pairs,1)} средний риск на цикл</span>
            </div>}
          </Panel>
          <Panel title="Где ожидается дефицит" note="Риск усредняется по позициям внутри группы. * Прогноз на позициях с известным фактом (для сравнения). Ожидание показывает, сколько позиций могут остаться без товара в выбранный день. Последний показатель суммирует случаи за весь период." action={<CsvButton name={'scenario-'+result.target_date} label="Скачать прогноз CSV" rows={() => [
            ['Дата','Группировка','Группа','ID','Позиций','Выбрано','Риск','Ожидание дефицита','Предупреждения','Факт','С фактом','Ожидание (с фактом)','FP','FN','Позиции × дни','Дней','Порог','Город','Категория','Магазин','Товар','Метод'],
            ...ranked.map(g=>[result.target_date,result.group_by,name(g),g.id,g.pairs,g.total,g.mean_risk,g.expected,g.alerts,g.actual,g.evaluated,g.matched_expected,g.fp,g.fn,g.expected_pair_days,result.days,result.threshold,query.city,query.category,query.store,query.product,result.method])
          ]}/>}>
            <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
              <label className="flex gap-2 items-center text-sm"><input type="checkbox" className="plain-range" checked={onlyRisk} onChange={e=>{setOnlyRisk(e.target.checked);setLimit(20);}}/>Только с предупреждениями</label>
              <select className="field" aria-label="Сортировка прогноза" value={sort} onChange={e=>{setSort(e.target.value as typeof sort);setLimit(20);}}>
                <option value="expected">По ожидаемому дефициту</option><option value="mean_risk">По среднему риску</option><option value="alerts">По предупреждениям</option><option value="expected_pair_days">По случаям за период</option>
              </select>
            </div>
            <div className="fp-ranking-scroll"><table className="ledger scenario-table num" aria-label="Рейтинг прогнозируемого дефицита" role="table">
              <thead><tr><th>Группа</th><th>Позиции</th><th>Средний риск</th><th>Ожидание</th><th>Предупреждения</th>{result.method==='direct_ml' && <><th>Факт</th><th>Прогноз*</th><th>С фактом</th></>}<th>Позиции × дни</th><th>Действия</th></tr></thead>
              <tbody>{ranked.slice(0,limit).map(g=><tr key={g.id}>
                <td><button type="button" onClick={()=>drill(g)} title="Уточнить сценарий">{name(g)} <ChevronRight className="inline" size={15}/></button></td>
                <td data-label="Позиции">{number(g.pairs)} / {number(g.total)}</td>
                <td data-label="Средний риск"><span className="risk-prob">{percent(g.mean_risk,1)}</span><div className="loss-track"><i style={{width:(g.mean_risk ?? 0)*100+'%'}}/></div></td>
                <td data-label="Ожидание">{g.pairs ? number(g.expected,1) : '—'}</td>
                <td data-label="Предупреждения">{g.pairs ? number(g.alerts) : "—"}</td>
                {result.method==='direct_ml' && <><td data-label="Факт">{number(g.actual)}</td><td data-label="Прогноз*">{number(g.matched_expected,1)}</td><td data-label="С фактом">{number(g.evaluated)} / {number(g.pairs)}</td></>}
                <td data-label="Позиции × дни">{g.pairs ? number(g.expected_pair_days,1) : '—'}</td>
                <td><Link className="text-leaf text-xs" to={link(g)}>Текущие позиции</Link></td>
              </tr>)}</tbody>
            </table></div>
            {!ranked.length && <p className="text-sm text-muted py-4">Нет групп с предупреждениями при этом пороге.</p>}
            {ranked.length>limit && <Button className="mt-4" onClick={()=>setLimit(n=>n+40)}>Показать ещё ({number(ranked.length-limit)})</Button>}
          </Panel>
          {result.method === 'direct_ml' && <Panel id="forecast-validation" title="Проверка прогноза на выбранную дату" note="Фактические данные закрытого месяца не используются в расчёте риска.">
            <Stats items={[
              ['Фактический дефицит',number(result.summary.actual),'Из '+number(result.summary.evaluated)+' наблюдений',Layers3,'sky'],
              ['Прогноз на этих позициях',number(result.summary.matched_expected,1),'Сумма вероятностей',ChartNoAxesCombined,'mint'],
              ['Верные решения',result.summary.evaluated ? percent((result.summary.correct ?? 0)/result.summary.evaluated,1):'—','При выбранном пороге',Clock3,'mint'],
              ['Ошибки',number(result.summary.fp)+' / '+number(result.summary.fn),'Ложные тревоги / пропуски',TriangleAlert,'amber'],
            ]}/>
          </Panel>}
        </>}
        <Panel title="Как читать прогноз">
          <p className="text-sm text-muted">{result.method === 'direct_ml' ? 'Все горизонты от 1 до 30 дней рассчитаны одной калиброванной моделью по снимку на дату отсечения. Фактические значения скрытого месяца добавлены только для проверки. При отсутствии факта позиция не участвует в оценке. Изменение порога влияет только на предупреждения. Сценарий не является прогнозом в реальном времени.' : <>Первый цикл использует сохранённые вероятности рабочей ML-модели. Для следующих дней применяется частота дефицита по дням недели за последние {result.lookback} завершённых календарных дней. Влияние первого прогноза уменьшается с горизонтом. Условия ежедневного пополнения считаются неизменными. Оценки на неделю и месяц не прошли отдельную проверку точности и не учитывают будущие изменения запасов, цен или акций. Данные относятся к дате расчёта, а не к реальному времени.</>}</p>
        </Panel>
      </>}
    </div>
  </div>;
}
