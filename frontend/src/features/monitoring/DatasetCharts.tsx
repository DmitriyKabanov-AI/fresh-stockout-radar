import { useCallback } from 'react';
import { splitParts } from './selection';
import type { Eda, Report } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { compact, formatFull, formatMonth, number, percent, slotTime } from '../../lib/format';
import type { ChartColors } from '../../lib/theme';

export function HourCurve({ eda }: { eda: Eda }) {
  const rows = eda.profile.hour_curve;
  const option = useCallback(
    (c: ChartColors) => ({
      xAxis: axis(c, {
        type: 'category',
        data: Array.from({ length: 24 }, (_, i) => slotTime(i)),
        splitLine: { show: false },
      }),
      yAxis: axis(c, {
        type: 'value',
        min: 0,
        axisLabel: { color: c.muted, formatter: (v: number) => percent(v) },
      }),
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => percent(v, 1) },
      series: [
        {
          type: 'line',
          smooth: 0.25,
          name: 'Пустых полок',
          symbol: 'none',
          data: Array.from({ length: 24 }, (_, i) => rows[(i + 6) % 24]?.rate),
          lineStyle: { width: 3, color: c.series[0] },
          itemStyle: { color: c.series[0] },
          areaStyle: { color: c.series[0], opacity: 0.14 },
        },
      ],
    }),
    [rows],
  );
  return <Chart option={option} label="Доля пустых полок по часам от поставки" />;
}

export function MonthlyChart({ eda }: { eda: Eda }) {
  const rows = eda.profile.monthly;
  const option = useCallback(
    (c: ChartColors) => ({
      xAxis: axis(c, {
        type: 'category',
        data: rows.map((r) => formatMonth(r.month)),
        splitLine: { show: false },
      }),
      yAxis: axis(c, {
        type: 'value',
        min: 0,
        axisLabel: { color: c.muted, formatter: (v: number) => percent(v) },
      }),
      tooltip: {
        trigger: 'axis',
        formatter: (p: { dataIndex: number }[]) => {
          const r = rows[p[0].dataIndex];
          return `${formatMonth(r.month)}<br/><b>${percent(r.oos_rate, 1)}</b> дней с дефицитом<br/>${number(r.pairs)} рядов`;
        },
      },
      series: [
        {
          type: 'bar',
          data: rows.map((r) => r.oos_rate),
          barCategoryGap: '25%',
          itemStyle: { color: c.series[3], borderRadius: [4, 4, 0, 0] },
        },
      ],
    }),
    [rows],
  );
  return <Chart option={option} label="Доля дней с дефицитом по месяцам" />;
}

export function SeriesHistogram({ eda }: { eda: Eda }) {
  const rows = eda.spark.quality.series.histogram;
  const option = useCallback(
    (c: ChartColors) => ({
      grid: { left: 8, right: 8, top: 28, bottom: 8, containLabel: true },
      xAxis: axis(c, {
        type: 'category',
        data: rows.map((r) => (r.to ? `${r.from}–${r.to}` : `от ${r.from}`)),
        splitLine: { show: false },
      }),
      yAxis: axis(c, { type: 'value', show: false }),
      tooltip: { trigger: 'item', valueFormatter: (v: number) => `${number(v)} рядов` },
      series: [
        {
          type: 'bar',
          name: 'Дней в ряду',
          data: rows.map((r) => r.pairs),
          barCategoryGap: '25%',
          itemStyle: { color: c.series[2], borderRadius: [4, 4, 0, 0] },
          label: {
            show: true,
            position: 'top',
            color: c.ink,
            formatter: (p: { value: number }) => compact(p.value),
          },
        },
      ],
    }),
    [rows],
  );
  return <Chart option={option} label="Распределение длины рядов в днях" />;
}

/** Блоки проверки на общей шкале времени. */
export function SplitTimeline({ report }: { report: Report }) {
  const parts = splitParts(report.splits);
  const day = 864e5;
  const from = Date.parse(parts[0].start);
  const span = Math.max(day, Date.parse(parts[parts.length - 1].end) - from + day);
  return (
    <div className="timeline num">
      {parts.map((p) => (
        <div key={p.key}>
          <b>{p.label}</b>
          <span className="dates">
            {formatFull(p.start)} – {formatFull(p.end)}
          </span>
          <span className="calendar" aria-hidden>
            <i
              style={{
                background: p.color,
                left: ((Date.parse(p.start) - from) / span) * 100 + '%',
                width: ((Date.parse(p.end) - Date.parse(p.start) + day) / span) * 100 + '%',
              }}
            />
          </span>
          <span>
            {number(p.rows)} из {number(p.rows_available)}
          </span>
          <span>
            Дефицит <b>{percent(p.prevalence, 1)}</b>
          </span>
        </div>
      ))}
    </div>
  );
}
