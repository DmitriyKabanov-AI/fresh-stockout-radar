import { useCallback } from 'react';
import { usePair, useAnalyticsLossFactor } from '../../api/client';
import { pairScenario, type PairScenario } from './pairScenario';
import type { Pair, Report } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { Button, Drawer, Facts, Message, RiskTag, Skeleton } from '../../components/ui';
import { categoryName, cityName, formatFull, formatShort, number, percent, slotTime } from '../../lib/format';
import type { ChartColors } from '../../lib/theme';

const cycleTime = (i: number) => slotTime(i);

export function OnsetChart({ onset_dist, scenario, group = false }: { onset_dist: number[]; scenario: PairScenario; group?: boolean }) {
  const active=scenario.factor<1;
  const option = useCallback(
    (c: ChartColors) => {
      return {
        xAxis: axis(c, {
          type: 'category',
          data: onset_dist.map((_, i) => cycleTime(i)),
          splitLine: { show: false },
        }),
        yAxis: axis(c, {
          type: 'value',
          min: 0,
          max: 1,
          axisLabel: { color: c.muted, formatter: (v: number) => percent(v) },
        }),
        tooltip: { trigger: 'axis', valueFormatter: (v: number) => percent(v) },
        series: [
          {
            type: 'line',
            name: active?'Без доп. закупки':group?'Средний накопленный риск':'Дефицит уже возник',
            data: scenario.baselineRisk,
            smooth: 0.2,
            symbol: 'none',
            lineStyle: { width: 2, color: c.series[3], type: active?'dashed':'solid' },
            itemStyle: { color: c.series[3] },
            areaStyle: { color: c.series[3], opacity: active?0:0.14 },
          },
          ...(active?[{
            type:'line', name:'С доп. закупкой', data:scenario.adjustedRisk, smooth:.2, symbol:'none',
            lineStyle:{width:2.5,color:c.series[0]}, itemStyle:{color:c.series[0]}, areaStyle:{color:c.series[0],opacity:.14}
          }]:[]),
        ],
      };
    },
    [onset_dist, scenario, active, group],
  );
  return <><Chart option={option} height={180} label={group ? "Средний риск дефицита по часам" : "Вероятность, что товар уже закончился, по часам"} />
    {active&&<p className="text-[13px] text-muted"><span className="text-beet">Без доп. закупки: {percent(scenario.baselineRisk.at(-1),1)}</span> · <span className="text-leaf">С доп. закупкой: {percent(scenario.adjustedRisk.at(-1),1)}</span></p>}
  </>;
}

export function DemandChart({ profile, scenario }: { profile: number[]; scenario: PairScenario }) {
  const active=scenario.factor<1;
  const option = useCallback(
    (c: ChartColors) => ({
      xAxis: axis(c, {
        type: 'category',
        data: profile.map((_, i) => cycleTime(i)),
        splitLine: { show: false },
      }),
      yAxis: axis(c, { type: 'value', splitNumber: 3 }),
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => number(v, 3) },
      series: [
        {
          type: 'bar',
          name: 'Спрос',
          data: profile,
          barCategoryGap: '20%',
          itemStyle: { color: active?c.line:c.series[0], borderRadius: [4, 4, 0, 0] },
        },
        ...(active?[
          {type:'line',name:'Продажи без доп. закупки',data:scenario.hourlySales,symbol:'none',lineStyle:{color:c.series[3],width:2,type:'dashed'},itemStyle:{color:c.series[3]}},
          {type:'line',name:'Продажи с доп. закупкой',data:scenario.adjustedHourlySales,symbol:'none',lineStyle:{color:c.series[0],width:2.5},itemStyle:{color:c.series[0]}},
        ]:[]),
      ],
    }),
    [profile,scenario,active],
  );
  return <><Chart option={option} height={160} label="Ожидаемый спрос по часам" />
    {active&&<p className="text-[13px] text-muted">Столбцы — спрос; <span className="text-beet">без закупки</span> и <span className="text-leaf">с закупкой</span> — ожидаемые продажи.</p>}
  </>;
}

export function HistoryCharts({ history, hours, date, scenario, group = false }: { history: Pair['history']; hours: number; date:string; scenario:PairScenario; group?: boolean }) {
  const active=scenario.factor<1;
  const make = useCallback(
    (c: ChartColors) => {
      const days=history.map(h=>h.date);
      if(active&&!days.includes(date))days.push(date);
      days.sort();
      const byDate=new Map(history.map(h=>[h.date,h]));
      const dates=days.map(formatShort);
      const forecastIndex=days.indexOf(date);
      const point=(value:number)=>days.map((_,i)=>i===forecastIndex?value:null);
      const marker=(name:string,value:number,grid:number,color:string,offset:number)=>({
        type:'scatter',name,xAxisIndex:grid,yAxisIndex:grid,data:point(value),symbol:'diamond',symbolSize:10,
        symbolOffset:[offset,0],itemStyle:{color,borderColor:c.surface,borderWidth:1}
      });
      return {
        axisPointer: { link: [{ xAxisIndex: 'all' }] },
        grid: [
          { left: 8, right: 16, top: 12, height: 100, containLabel: true },
          { left: 8, right: 16, top: 138, height: 84, containLabel: true },
        ],
        xAxis: [
          axis(c, { type: 'category', data: dates, axisLabel: { show: false }, splitLine: { show: false } }),
          axis(c, { type: 'category', gridIndex: 1, data: dates, splitLine: { show: false } }),
        ],
        yAxis: [
          axis(c, { type: 'value', splitNumber: 2, axisLabel: { color: c.muted, width: 32 } }),
          axis(c, { type: 'value', gridIndex: 1, min: 0, ...(group ? {splitNumber: 3} : {max: hours, interval: 8}) }),
        ],
        tooltip: { trigger: 'axis' },
        series: [
          {
            type: 'line',
            name: 'Продажи',
            data: days.map(d => byDate.get(d)?.sales??null),
            symbol: 'none',
            lineStyle: { width: 2, color: c.series[0] },
            itemStyle: { color: c.series[0] },
          },
          {
            type: 'bar',
            name: 'Часов без товара',
            xAxisIndex: 1,
            yAxisIndex: 1,
            data: days.map(d => byDate.get(d)?.oos_hours??null),
            itemStyle: { color: c.series[3], borderRadius: [3, 3, 0, 0] },
          },
          ...(active?[
            marker('Продажи без закупки',scenario.baselineSales,0,c.series[3],-5),
            marker('Продажи с закупкой',scenario.adjustedSales,0,c.series[0],5),
            marker('Часы без закупки',scenario.baselineHours,1,c.series[3],-5),
            marker('Часы с закупкой',scenario.adjustedHours,1,c.series[0],5),
          ]:[]),
        ],
      };
    },
    [history, hours, date, scenario, active, group],
  );
  return (
    <>
      <p className="text-[13px] text-muted">Сверху продажи за день, снизу часы без товара {group ? 'суммарно по позициям (позиция × час)' : hours === 24 ? 'за календарные сутки' : 'в интервале 06:00–22:00'}.</p>
      <Chart option={make} height={236} label="Продажи и часы дефицита по дням" />
      {active&&<p className="text-[13px] text-muted">Ромбы на {formatFull(date)} — прогноз, не факт: <span className="text-beet">без закупки ({number(scenario.baselineSales,2)} норм. ед. / {number(scenario.baselineHours,1)} ч)</span> · <span className="text-leaf">с закупкой ({number(scenario.adjustedSales,2)} норм. ед. / {number(scenario.adjustedHours,1)} ч)</span>.</p>}
    </>
  );
}

/** Вклады признаков в логит: вправо — повышают риск, влево — снижают. */
function Factors({ pair, names }: { pair: Pair; names: Record<string, string> }) {
  const { factors, factor_values } = pair.prediction;
  const max = Math.max(...factor_values.map(Math.abs), 1e-9);
  return (
    <ul className="space-y-2">
      {factors.map((f, i) => {
        const v = factor_values[i];
        return (
          <li key={f} className="grid grid-cols-[minmax(0,1fr)_32%] items-center gap-3 text-sm">
            <span>
              {names[f] ?? f} <span className="text-muted">{v > 0 ? 'повышает риск' : 'снижает риск'}</span>
            </span>
            <span
              aria-hidden
              className="relative h-3 before:absolute before:inset-y-[-3px] before:left-1/2 before:w-px before:bg-line"
            >
              <span
                className="absolute inset-y-0"
                style={{
                  width: `${(Math.abs(v) / max) * 50}%`,
                  [v > 0 ? 'left' : 'right']: '50%',
                  background: v > 0 ? 'var(--s4)' : 'var(--s3)',
                  borderRadius: v > 0 ? '0 4px 4px 0' : '4px 0 0 4px',
                }}
              />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function PairDrawer({
  report,
  store,
  product,
  onClose,
}: {
  report: Report;
  store?: number;
  product?: number;
  onClose: () => void;
}) {
  const open = store !== undefined && product !== undefined;
  const { data, error } = usePair(report.run_id, store, product);
  const p = data?.prediction;
  const factor=useAnalyticsLossFactor();
  const scenario=p?pairScenario(p,factor):undefined;
  const block = 'mt-7 text-2xl leading-tight';
  return (
    <Drawer open={open} onClose={onClose} title={`Магазин ${store}, товар ${product}`}>
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-4xl leading-none">
          Магазин {store}, товар {product}
        </h2>
        <Button onClick={onClose} aria-label="Закрыть карточку" icon>
          <svg viewBox="0 0 16 16" className="size-4" aria-hidden>
            <path d="m3 3 10 10M13 3 3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </Button>
      </div>
      {error && (
        <div className="mt-6">
          <Message title="Карточка не загрузилась">{error.message}</Message>
        </div>
      )}
      {!data && !error && (
        <div className="mt-6 space-y-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      )}
      {data && p && scenario && (
        <>
          <p className="mt-2 text-muted">
            {cityName(p.city_id, report.labels.cities)},{' '}
            {categoryName(p.first_category_id, report.labels.categories).toLowerCase()} · прогноз на {formatFull(p.target_date)}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <RiskTag value={p.probability} threshold={report.cost.threshold} />
            <span>
              {p.alert
                ? `Если закончится, то скорее всего около ${cycleTime(p.onset_slot)}`
                : 'Риск ниже порога, дополнительный заказ не нужен'}
            </span>
          </div>
          {scenario.factor<1&&<p className="mt-3 text-sm text-muted">Сценарий закупки: покрыто {percent(1-scenario.factor,1)} ожидаемого дефицита. Риск ML и фактическая история не изменяются.</p>}
          <Facts
            className="mt-5 grid-cols-3"
            items={[
              [
                'Потери спроса',
                number(scenario.adjustedLoss, 2),
                `${percent(scenario.adjustedLoss / Math.max(p.demand_forecast, 1e-9))} прогноза`,
              ],
              ['Часов без товара', number(scenario.adjustedHours, 1), 'из ' + p.onset_dist.length],
              ['Дней с дефицитом', percent(p.oos_rate28), report.holdout ? '28 дней до ' + formatShort(report.holdout.origin) : 'за 28 дней'],
            ]}
          />
          <h3 className={block}>Когда полка опустеет</h3>
          <OnsetChart onset_dist={p.onset_dist} scenario={scenario} />
          <h3 className={block}>Почему такой риск</h3>
          <div className="mt-3">
            {p.factors.length ? <Factors pair={data} names={report.feature_names} /> : <p className="text-sm text-muted">В сохранённых артефактах нет вкладов признаков для этого горизонта.</p>}
          </div>
          <h3 className={block}>Спрос в течение дня</h3>
          <DemandChart profile={p.profile} scenario={scenario} />
          <h3 className={block}>Последние {data.history.length} дн.</h3>
          {data.history.length ? (
            <HistoryCharts history={data.history} hours={p.onset_dist.length} date={p.target_date} scenario={scenario} />
          ) : (
            <p className="text-muted">История недоступна.</p>
          )}
          <p className="mt-6 text-[13px] text-muted">
            Спрос и потери — в нормализованных единицах датасета, это не штуки и не рубли.
          </p>
        </>
      )}
    </Drawer>
  );
}
