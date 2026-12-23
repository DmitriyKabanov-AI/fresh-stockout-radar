import { useMemo, useState } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import type { PredictionFull, Report } from '../../api/types';
import { useAnalyticsLossFactor, useGroupDetail } from '../../api/client';
import { Button, Drawer, Facts, Message, RiskTag, Skeleton } from '../../components/ui';
import { categoryName, cityName, formatFull, number, percent } from '../../lib/format';
import { DemandChart, HistoryCharts, OnsetChart, PairDrawer } from './PairDrawer';
import { pairScenario, type PairScenario } from './pairScenario';

/** Sum extensive quantities; average probability across the selected cohort. */
export function aggregateGroup(rows: PredictionFull[], factor: number) {
  const values = rows.map(r => pairScenario(r, factor));
  const size = rows.length;
  const sum = (key: 'baselineHours' | 'adjustedHours' | 'baselineLoss' | 'adjustedLoss' | 'baselineSales' | 'adjustedSales') =>
    values.reduce((n, r) => n + r[key], 0);
  const series = (key: 'baselineRisk' | 'adjustedRisk' | 'hourlySales' | 'adjustedHourlySales', average = false) =>
    Array.from({length: rows[0]?.profile.length ?? 24}, (_, i) =>
      values.reduce((n,r) => n + (r[key][i] ?? 0), 0) / (average ? Math.max(1,size) : 1));
  const scenario: PairScenario = {
    factor: values[0]?.factor ?? 1,
    baselineRisk: series('baselineRisk', true), adjustedRisk: series('adjustedRisk', true),
    baselineHours: sum('baselineHours'), adjustedHours: sum('adjustedHours'),
    baselineLoss: sum('baselineLoss'), adjustedLoss: sum('adjustedLoss'),
    baselineSales: sum('baselineSales'), adjustedSales: sum('adjustedSales'),
    hourlySales: series('hourlySales'), adjustedHourlySales: series('adjustedHourlySales'),
  };
  return {
    scenario,
    profile: Array.from({length: rows[0]?.profile.length ?? 24}, (_,i) => rows.reduce((n,r) => n + (r.profile[i] ?? 0), 0)),
    demand: rows.reduce((n,r) => n+r.demand_forecast,0),
    risk: rows.reduce((n,r) => n+r.probability,0)/Math.max(1,size),
    alertCount: rows.filter(r=>r.alert).length,
    known: rows.filter(r=>r.oos_today!=null).length,
    out: rows.filter(r=>(r.oos_today??0)>0).length,
  };
}

export function GroupDrawer({ report, kind, id, filter, onClose }: {
  report: Report; kind: 'stores' | 'products'; id: number; filter?: number; onClose: () => void;
}) {
  const stores = kind === 'stores';
  const title = (stores ? 'Магазин ' : 'Товар ') + id;
  const {data, error} = useGroupDetail(report.run_id, kind, id, filter);
  const factor = useAnalyticsLossFactor();
  const aggregate = useMemo(() => data ? aggregateGroup(data.rows, factor) : undefined, [data, factor]);
  const [pair, setPair] = useState<PredictionFull>();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(20);
  const [sort,setSort] = useState<'risk'|'loss'>('risk');
  const opposite = stores ? 'product_id' : 'store_id';
  const otherName = stores ? 'Товар' : 'Магазин';
  const rows = useMemo(() => (data?.rows ?? []).filter(r=>String(r[opposite]).includes(search))
    .sort((a,b)=>sort==='risk'?b.probability-a.probability:b.lost_demand-a.lost_demand), [data, opposite, search, sort]);
  const block = 'mt-7 text-2xl leading-tight';
  // Only one modal is mounted at any time. Closing the pair restores the group.
  if (pair) return <PairDrawer report={report} store={pair.store_id} product={pair.product_id} onClose={()=>setPair(undefined)} />;
  return <Drawer open onClose={onClose} title={title}>
    <div className="flex items-start justify-between gap-4">
      <h2 className="text-4xl leading-none">{title}</h2>
      <Button onClick={onClose} aria-label="Закрыть карточку" icon><X size={16}/></Button>
    </div>
    {error ? <div className="mt-6"><Message title="Карточка не загрузилась">{error.message}</Message></div> :
      !data || !aggregate ? <div className="mt-6 space-y-4"><Skeleton className="h-24"/><Skeleton className="h-44"/><Skeleton className="h-44"/></div> :
      <>
        <p className="mt-2 text-muted">{stores ? cityName(data.rows[0].city_id,report.labels.cities) : categoryName(data.rows[0].first_category_id,report.labels.categories)} · прогноз на {formatFull(data.target_date)}</p>
        <div className="mt-5 flex flex-wrap items-center gap-3"><RiskTag value={aggregate.risk} threshold={report.cost.threshold}/><span>Средний риск · {number(aggregate.alertCount)} предупреждений из {number(data.rows.length)} позиций</span></div>
        {aggregate.scenario.factor<1 && <p className="mt-3 text-sm text-muted">Сценарий закупки: покрыто {percent(1-aggregate.scenario.factor,1)} ожидаемого дефицита. Риск ML и фактическая история не изменяются.</p>}
        <Facts className="mt-5 grid-cols-3" items={[
          ['Потери спроса',number(aggregate.scenario.adjustedLoss,2),percent(aggregate.scenario.adjustedLoss/Math.max(aggregate.demand,1e-9),1)+' спроса'],
          ['Часов без товара',number(aggregate.scenario.adjustedHours,1),'Сумма по позициям'],
          ['Факт дефицита',aggregate.known?number(aggregate.out):'—','Из '+number(aggregate.known)+' наблюдений'],
        ]}/>
        <h3 className={block}>Когда возникает дефицит</h3>
        <p className="mt-2 text-sm text-muted">Средний накопленный риск по {number(data.rows.length)} позициям.</p>
        <OnsetChart onset_dist={aggregate.profile} scenario={aggregate.scenario} group/>
        <h3 className={block}>Спрос в течение дня</h3>
        <DemandChart profile={aggregate.profile} scenario={aggregate.scenario}/>
        <h3 className={block}>Последние {data.history.length} дн.</h3>
        {data.history.length ? <HistoryCharts history={data.history} hours={24} date={data.target_date} scenario={aggregate.scenario} group/> : <p className="text-muted">История недоступна.</p>}
        <h3 className={block}>{stores ? 'Товары магазина' : 'Магазины с товаром'}</h3>
        <p className="mt-2 text-sm text-muted">Откройте позицию для почасового прогноза и факторов риска.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input className="field min-w-0 flex-1" aria-label={'Поиск · '+otherName} placeholder="Поиск по ID" inputMode="numeric" value={search} onChange={e=>{setSearch(e.target.value.replace(/\D/g,''));setLimit(20);}}/>
          <select className="field" aria-label="Сортировка позиций" value={sort} onChange={e=>{setSort(e.target.value as 'risk'|'loss');setLimit(20);}}><option value="risk">По риску</option><option value="loss">По потерям</option></select>
        </div>
        <div className="mt-3 divide-y divide-line border-y border-line">
          {rows.slice(0,limit).map(r=><button type="button" className="flex w-full items-center justify-between gap-2 py-3 text-left hover:bg-sunken focus-visible:outline focus-visible:outline-leaf" key={r[opposite]} onClick={()=>setPair(r)} aria-label={'Открыть позицию: '+otherName+' '+r[opposite]}>
            <span className="min-w-0"><b>{otherName} {r[opposite]}</b><span className="block text-xs text-muted">{stores?categoryName(r.first_category_id,report.labels.categories):cityName(r.city_id,report.labels.cities)}</span></span>
            <RiskTag value={r.probability} threshold={report.cost.threshold}/>
            <span className="shrink-0 text-right num"><b>{number(r.lost_demand*factor,2)}</b><small className="block text-muted">потери</small></span><ArrowUpRight size={14} className="shrink-0 text-muted"/>
          </button>)}
          {!rows.length&&<p className="py-4 text-sm text-muted">Нет подходящих позиций.</p>}
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 text-sm text-muted"><span>{number(Math.min(limit,rows.length))} из {number(rows.length)}</span>{rows.length>limit&&<Button onClick={()=>setLimit(limit+40)}>Показать ещё</Button>}</div>
        <p className="mt-6 text-[13px] text-muted">Спрос и потери — в нормализованных единицах датасета.</p>
      </>}
  </Drawer>;
}
