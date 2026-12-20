import { useCallback, useState } from 'react';
import type { Report } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { Facts } from '../../components/ui';
import { number, percent } from '../../lib/format';
import type { ChartColors } from '../../lib/theme';

export const costAt = (r: Report['threshold_sweep'][number], ratio: number) =>
  ((r.fp + r.fn * ratio) * 1000) / (r.tp + r.fp + r.fn + r.tn);

/** Сколько стоит пропуск относительно ложной тревоги — и какой порог из этого следует. */
export function CostTuner({ report }: { report: Report }) {
  const initial = report.cost.fn / report.cost.fp;
  const [ratio, setRatio] = useState(Math.min(20, Math.max(1, Math.round(initial))));
  const sweep = report.threshold_sweep;
  const threshold = 1 / (1 + ratio);
  const at = sweep.reduce((a, b) =>
    Math.abs(b.threshold - threshold) < Math.abs(a.threshold - threshold) ? b : a,
  );
  const n = at.tp + at.fp + at.fn + at.tn;
  const option = useCallback(
    (c: ChartColors) => ({
      grid: { left: 8, right: 24, top: 28, bottom: 24, containLabel: true },
      xAxis: axis(c, {
        type: 'value',
        min: 0,
        max: 1,
        name: 'Порог вероятности',
        nameLocation: 'middle',
        nameGap: 28,
        axisLabel: { color: c.muted, formatter: (v: number) => percent(v) },
        splitLine: { show: false },
      }),
      yAxis: axis(c, { type: 'value', splitNumber: 4 }),
      tooltip: {
        trigger: 'axis',
        formatter: (p: { value: [number, number] }[]) =>
          `Порог ${percent(p[0].value[0])}<br/>Цена на 1000: <b>${number(p[0].value[1])}</b>`,
      },
      series: [
        {
          type: 'line',
          data: sweep.map((r) => [r.threshold, costAt(r, ratio)]),
          symbol: 'none',
          lineStyle: { width: 2, color: c.series[0] },
          itemStyle: { color: c.series[0] },
          markLine: {
            symbol: 'none',
            silent: true,
            animation: false,
            lineStyle: { color: c.ink, width: 2, type: 'solid' },
            label: { color: c.ink, formatter: `порог ${percent(threshold)}` },
            data: [{ xAxis: threshold }],
          },
        },
      ],
    }),
    [sweep, ratio, threshold],
  );
  return (
    <>
      <label className="block text-sm">
        Пропущенный дефицит обходится в <b className="num font-tag text-2xl">{ratio}</b>{' '}
        {ratio === 1 ? 'раз' : ratio < 5 ? 'раза' : 'раз'} дороже ложной тревоги
        <input
          type="range"
          min={1}
          max={20}
          value={ratio}
          onChange={(e) => setRatio(Number(e.target.value))}
          className="plain-range mt-2 block w-full"
        />
      </label>
      <Chart option={option} height={230} label="Цена ошибок в зависимости от порога" />
      <Facts
        className="mt-4 grid-cols-2 sm:grid-cols-4"
        items={[
          ['Цена на 1000', number(costAt(at, ratio))],
          ['Предупреждений', percent((at.tp + at.fp) / n)],
          ['Найдено дефицитов', percent(at.tp / (at.tp + at.fn))],
          ['Из них сбылось', at.tp + at.fp ? percent(at.tp / (at.tp + at.fp)) : '—'],
        ]}
      />
      <p className="mt-4 text-[13px] text-muted">
        Расчёт на тестовых данных, рабочий порог не меняется. Сейчас он {percent(report.cost.threshold, 1)} и
        зависит от COST_FP и COST_FN в .env.
      </p>
    </>
  );
}
