import { useState } from 'react';
import { Procurement } from '../features/forecast/Procurement';
import { useProcurement } from '../features/forecast/procurement';
import '../features/forecast/forecast.css';
import { CalendarDays, Filter, Play } from 'lucide-react';
import { useProducts, useScenario, useStores } from '../api/client';
import type { ScenarioGroup } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { useForecastSelection } from '../app/ForecastContext';
import { Button, Field, Message, PageTitle, Panel, Skeleton } from '../components/ui';
import { categoryName, cityName, formatFull, formatShort, percent } from '../lib/format';

const groups: { key: ScenarioGroup; label: string }[] = [
  { key: 'product', label: 'Товары' }, { key: 'category', label: 'Категории' }, { key: 'store', label: 'Магазины' },
];
export default function Forecast() {
  const report = useReportData();
  const { initial, draft, query, patch, run: apply, targetDate, cutoff, forecastStart, forecastEnd, maxDays, purchasePercent: reserve, setPurchasePercent: setReserve } = useForecastSelection();
  const [confirmed,setConfirmed]=useState<Record<string,number>>({});
  const stores = useStores(report.run_id, draft.city);
  const products = useProducts(report.run_id, draft.category);
  const scenario = useScenario(report.run_id, query);
  const result = scenario.data;
  const procurement = useProcurement(report.run_id, query, result);
  const dirty = JSON.stringify(draft) !== JSON.stringify(query);
  const select = (s: string) => s === '' ? undefined : Number(s);
  const run = apply;
  return <div className="forecast-planning">
    <PageTitle title="Прогноз" action={<span className="date-label"><CalendarDays size={16}/>Обучение до {formatFull(cutoff)}</span>}>
      Прогноз дефицита и план закупок на выбранную дату.
    </PageTitle>
    <nav className="fp-nav" aria-label="Разделы прогноза">
      <a href="#forecast-settings">Настройки</a><a href="#forecast-orders">План закупок</a>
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
              <Button onClick={() => {run(initial); setReserve(0); setConfirmed({});}}><Filter size={15}/>Сбросить</Button>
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
        </>}
      </>}
    </div>
  </div>;
}
