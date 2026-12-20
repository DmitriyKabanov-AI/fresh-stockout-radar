import { useCallback } from 'react';
import type { Report } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { cityName, formatFull, formatShort, number, percent } from '../../lib/format';
import type { ChartColors } from '../../lib/theme';

export function TrendChart({ report }: { report: Report }) {
  const { trend } = report;
  const option = useCallback((c: ChartColors) => ({
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 14, itemHeight: 4, textStyle: { color: c.ink } },
    xAxis: axis(c, { type: 'category', data: trend.map((t) => formatShort(t.date)), splitLine: { show: false } }),
    yAxis: axis(c, { type: 'value', min: 0, axisLabel: { color: c.muted, formatter: (v: number) => percent(v) } }),
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => percent(v, 1) },
    series: [
      { type: 'line', name: 'Факт', data: trend.map((t) => t.actual), symbol: 'none', lineStyle: { width: 2, color: c.series[3] }, itemStyle: { color: c.series[3] } },
      { type: 'line', name: 'Прогноз', data: trend.map((t) => t.predicted), symbol: 'none', lineStyle: { width: 2, color: c.series[0] }, itemStyle: { color: c.series[0] } },
    ],
  }), [trend]);
  return <Chart option={option} label="Доля дефицитов по дням: факт и прогноз" />;
}

const PSI = { ok: 'стабильно', warn: 'заметный сдвиг', bad: 'сильный сдвиг' };
const psiState = (v: number) => (v < 0.1 ? 'ok' : v < 0.25 ? 'warn' : 'bad');

/** PSI последнего дня теста относительно обучающей выборки. */
export function DriftTable({ report }: { report: Report }) {
  const features = Object.keys(report.drift[0] ?? {}).filter((k) => k !== 'date');
  const last = report.drift[report.drift.length - 1];
  const icon = { ok: 'M3 8a5 5 0 1 0 10 0A5 5 0 1 0 3 8Z', warn: 'M8 2 14 8 8 14 2 8Z', bad: 'M8 2.5 14.5 13.5h-13Z' };
  const color = { ok: 'text-leaf', warn: 'text-ink', bad: 'text-beet' };
  return (
    <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
      <thead><tr className="border-b border-line"><th className="th pl-0">Признак</th><th className="th text-right">Последний день</th><th className="th text-right">Максимум</th><th className="th">Состояние</th></tr></thead>
      <tbody>{features.map((f) => {
        const series = report.drift.map((d) => d[f]).filter((v): v is number => typeof v === 'number');
        const now = typeof last[f] === 'number' ? (last[f] as number) : null;
        const state = now === null ? null : psiState(now);
        return (
          <tr key={f} className="border-b border-line/60">
            <td className="td pl-0">{report.feature_names[f] ?? f}</td>
            <td className="td num text-right">{number(now, 3)}</td>
            <td className="td num text-right">{number(series.length ? Math.max(...series) : null, 3)}</td>
            <td className={`td ${state ? color[state] : ''}`}>{state && (
              <span className="inline-flex items-center gap-1.5"><svg viewBox="0 0 16 16" className="size-2.5" aria-hidden><path d={icon[state]} fill="currentColor" /></svg>{PSI[state]}</span>)}</td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

export function ImportanceChart({ report }: { report: Report }) {
  const rows = report.importance.slice(0, 12);
  const names = report.feature_names;
  const option = useCallback((c: ChartColors) => ({
    grid: { left: 8, right: 48, top: 4, bottom: 4, containLabel: true },
    xAxis: axis(c, { type: 'value', show: false }),
    yAxis: axis(c, { type: 'category', inverse: true, data: rows.map((r) => names[r.feature] ?? r.feature), axisLine: { show: false }, axisLabel: { color: c.ink, fontSize: 12 } }),
    tooltip: { trigger: 'item', valueFormatter: (v: number) => number(v, 4) },
    series: [{ type: 'bar', barMaxWidth: 16, data: rows.map((r) => r.value), itemStyle: { color: c.series[2], borderRadius: [0, 4, 4, 0] },
      label: { show: true, position: 'right', color: c.muted, formatter: (p: { value: number }) => number(p.value, 2) } }],
  }), [rows, names]);
  return <Chart option={option} height={rows.length * 28 + 12} label="Средний вклад признаков в прогноз" />;
}

export function BacktestTable({ report }: { report: Report }) {
  return (
    <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
      <thead><tr className="border-b border-line">{['Обучение до', 'Окно проверки', 'ROC-AUC', 'AP', 'Brier'].map((h, i) =>
        <th key={h} className={`th ${i > 1 ? 'text-right' : ''} ${i ? '' : 'pl-0'}`}>{h}</th>)}</tr></thead>
      <tbody>{report.backtest.map((f) => (
        <tr key={f.start} className="border-b border-line/60">
          <td className="td pl-0">{formatFull(f.train_end)}</td><td className="td">{formatShort(f.start)} – {formatShort(f.end)}</td>
          <td className="td num text-right">{number(f.roc_auc, 4)}</td><td className="td num text-right">{number(f.average_precision, 4)}</td>
          <td className="td num text-right">{number(f.brier_score, 4)}</td>
        </tr>))}</tbody>
    </table></div>
  );
}

export function SegmentTable({ report }: { report: Report }) {
  const rows = [...report.segments].sort((a, b) => b.cost_per_1000 - a.cost_per_1000);
  return (
    <div className="max-h-96 overflow-auto"><table className="w-full min-w-[520px] text-sm">
      <thead className="sticky top-0 bg-surface"><tr className="border-b border-line">{['Город', 'Дефицит', 'ROC-AUC', 'Найдено', 'Сбылось', 'Цена / 1000'].map((h, i) =>
        <th key={h} className={`th ${i ? 'text-right' : 'pl-0'}`}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((s) => (
        <tr key={s.city_id} className="border-b border-line/60">
          <td className="td pl-0">{cityName(s.city_id, report.labels.cities)}</td><td className="td num text-right">{percent(s.prevalence)}</td>
          <td className="td num text-right">{number(s.roc_auc, 3)}</td><td className="td num text-right">{percent(s.sensitivity)}</td>
          <td className="td num text-right">{percent(s.precision)}</td><td className="td num text-right">{number(s.cost_per_1000)}</td>
        </tr>))}</tbody>
    </table></div>
  );
}
