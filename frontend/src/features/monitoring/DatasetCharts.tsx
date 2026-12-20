import { useCallback } from 'react';
import type { Eda, Report } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { compact, formatFull, formatMonth, number, percent, slotTime } from '../../lib/format';
import type { ChartColors } from '../../lib/theme';

export function HourCurve({ eda }: { eda: Eda }) {
  const rows = eda.profile.hour_curve;
  const option = useCallback((c: ChartColors) => ({
    xAxis: axis(c, { type: 'category', data: Array.from({ length: 24 }, (_, i) => slotTime(i)), splitLine: { show: false } }),
    yAxis: axis(c, { type: 'value', min: 0, axisLabel: { color: c.muted, formatter: (v: number) => percent(v) } }),
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => percent(v, 1) },
    series: [{ type: 'line', step: 'middle', name: 'Пустых полок', symbol: 'none', data: Array.from({ length: 24 }, (_, i) => rows[(i + 6) % 24]?.rate),
      lineStyle: { width: 2, color: c.series[3] }, itemStyle: { color: c.series[3] }, areaStyle: { color: c.series[3], opacity: 0.14 } }],
  }), [rows]);
  return <Chart option={option} label="Доля пустых полок по часам от поставки" />;
}

export function MonthlyChart({ eda }: { eda: Eda }) {
  const rows = eda.profile.monthly;
  const option = useCallback((c: ChartColors) => ({
    xAxis: axis(c, { type: 'category', data: rows.map((r) => formatMonth(r.month)), splitLine: { show: false } }),
    yAxis: axis(c, { type: 'value', min: 0, axisLabel: { color: c.muted, formatter: (v: number) => percent(v) } }),
    tooltip: { trigger: 'axis', formatter: (p: { dataIndex: number }[]) => {
      const r = rows[p[0].dataIndex];
      return `${formatMonth(r.month)}<br/><b>${percent(r.oos_rate, 1)}</b> дней с дефицитом<br/>${number(r.pairs)} рядов`;
    } },
    series: [{ type: 'bar', data: rows.map((r) => r.oos_rate), barCategoryGap: '25%', itemStyle: { color: c.series[3], borderRadius: [4, 4, 0, 0] } }],
  }), [rows]);
  return <Chart option={option} label="Доля дней с дефицитом по месяцам" />;
}

export function SeriesHistogram({ eda }: { eda: Eda }) {
  const rows = eda.spark.quality.series.histogram;
  const option = useCallback((c: ChartColors) => ({
    grid: { left: 8, right: 8, top: 28, bottom: 8, containLabel: true },
    xAxis: axis(c, { type: 'category', data: rows.map((r) => (r.to ? `${r.from}–${r.to}` : `от ${r.from}`)), splitLine: { show: false } }),
    yAxis: axis(c, { type: 'value', show: false }),
    tooltip: { trigger: 'item', valueFormatter: (v: number) => `${number(v)} рядов` },
    series: [{ type: 'bar', name: 'Дней в ряду', data: rows.map((r) => r.pairs), barCategoryGap: '25%', itemStyle: { color: c.series[2], borderRadius: [4, 4, 0, 0] },
      label: { show: true, position: 'top', color: c.ink, formatter: (p: { value: number }) => compact(p.value) } }],
  }), [rows]);
  return <Chart option={option} label="Распределение длины рядов в днях" />;
}

/** Блоки проверки на общей шкале времени. */
export function SplitTimeline({ report }: { report: Report }) {
  const blocks = [
    ['train', 'Обучение', 'var(--s1)'], ['calibration', 'Калибровка', 'var(--s2)'],
    ['validation', 'Выбор модели', 'var(--s3)'], ['test', 'Тест', 'var(--s4)'],
  ] as const;
  const time = (iso: string) => new Date(`${iso}T00:00:00Z`).getTime();
  const from = time(report.splits.train.start);
  const to = time(report.asof);
  const day = 864e5;
  return (
    <div className="space-y-3">
      {blocks.map(([key, name, color]) => {
        const s = report.splits[key];
        return (
          <div key={key} className="grid items-center gap-x-4 gap-y-1 text-sm md:grid-cols-[8rem_minmax(0,1fr)_22rem]">
            <span className="font-medium">{name}</span>
            <span aria-hidden className="relative h-4 rounded bg-sunken">
              <span className="absolute inset-y-0 rounded" style={{ background: color, left: `${((time(s.start) - from) / (to - from)) * 100}%`,
                width: `max(4px, ${((time(s.end) - time(s.start) + day) / (to - from)) * 100}%)` }} />
            </span>
            <span className="num text-muted">{formatFull(s.start)} – {formatFull(s.end)}, {compact(s.rows)} строк</span>
          </div>
        );
      })}
    </div>
  );
}
