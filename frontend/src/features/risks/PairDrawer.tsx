import { useCallback } from 'react';
import { usePair } from '../../api/client';
import type { Pair, Report } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { Button, Drawer, Facts, Message, RiskTag, Skeleton } from '../../components/ui';
import { categoryName, cityName, formatFull, formatShort, number, percent, slotTime } from '../../lib/format';
import type { ChartColors } from '../../lib/theme';

const cycleTime = (i: number) => slotTime(i) + (i >= 18 ? ' +1' : '');

function OnsetChart({ pair }: { pair: Pair }) {
  const { onset_dist, probability } = pair.prediction;
  const option = useCallback(
    (c: ChartColors) => {
      let sum = 0;
      const empty = onset_dist.map((v) => (sum += v) * probability);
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
            name: 'Дефицит уже возник',
            data: empty,
            smooth: 0.2,
            symbol: 'none',
            lineStyle: { width: 2, color: c.series[3] },
            itemStyle: { color: c.series[3] },
            areaStyle: { color: c.series[3], opacity: 0.14 },
          },
        ],
      };
    },
    [onset_dist, probability],
  );
  return <Chart option={option} height={180} label="Вероятность, что товар уже закончился, по часам" />;
}

function DemandChart({ pair }: { pair: Pair }) {
  const { profile } = pair.prediction;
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
          itemStyle: { color: c.series[0], borderRadius: [4, 4, 0, 0] },
        },
      ],
    }),
    [profile],
  );
  return <Chart option={option} height={160} label="Ожидаемый спрос по часам" />;
}

function HistoryCharts({ history, hours }: { history: Pair['history']; hours: number }) {
  const make = useCallback(
    (c: ChartColors) => {
      const dates = history.map((h) => formatShort(h.date));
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
          axis(c, { type: 'value', gridIndex: 1, min: 0, max: hours, interval: 8 }),
        ],
        tooltip: { trigger: 'axis' },
        series: [
          {
            type: 'line',
            name: 'Продажи',
            data: history.map((h) => h.sales),
            symbol: 'none',
            lineStyle: { width: 2, color: c.series[0] },
            itemStyle: { color: c.series[0] },
          },
          {
            type: 'bar',
            name: 'Часов без товара',
            xAxisIndex: 1,
            yAxisIndex: 1,
            data: history.map((h) => h.oos_hours),
            itemStyle: { color: c.series[3], borderRadius: [3, 3, 0, 0] },
          },
        ],
      };
    },
    [history, hours],
  );
  return (
    <>
      <p className="text-[13px] text-muted">Сверху продажи за день, снизу часы без товара {hours === 24 ? 'за календарные сутки' : 'в интервале 06:00–22:00'}.</p>
      <Chart option={make} height={236} label="Продажи и часы дефицита по дням" />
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
      {data && p && (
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
          <Facts
            className="mt-5 grid-cols-3"
            items={[
              [
                'Потери спроса',
                number(p.lost_demand, 2),
                `${percent(p.lost_demand / Math.max(p.demand_forecast, 1e-9))} прогноза`,
              ],
              ['Часов без товара', number(p.expected_hours, 1), 'из ' + p.onset_dist.length],
              ['Дней с дефицитом', percent(p.oos_rate28), report.holdout ? '28 дней до ' + formatShort(report.holdout.origin) : 'за 28 дней'],
            ]}
          />
          <h3 className={block}>Когда полка опустеет</h3>
          <OnsetChart pair={data} />
          <h3 className={block}>Почему такой риск</h3>
          <div className="mt-3">
            {p.factors.length ? <Factors pair={data} names={report.feature_names} /> : <p className="text-sm text-muted">В сохранённых артефактах нет вкладов признаков для этого горизонта.</p>}
          </div>
          <h3 className={block}>Спрос в течение дня</h3>
          <DemandChart pair={data} />
          <h3 className={block}>Последние {data.history.length} дн.</h3>
          {data.history.length ? (
            <HistoryCharts history={data.history} hours={p.onset_dist.length} />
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
