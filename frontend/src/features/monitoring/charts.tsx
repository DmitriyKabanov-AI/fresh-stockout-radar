import type { Report } from '@/api/schemas';
import { EChart } from '@/components/EChart';
import { axis } from '@/lib/echartsTheme';
import { fmt } from '@/lib/format';

export function TrendChart({ trend, height }: { trend: Report['trend']; height: number }) {
  return (
    <EChart
      height={height}
      deps={[trend]}
      build={(p) => ({
        grid: { left: 8, right: 12, top: 32, bottom: 8, containLabel: true },
        tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmt.pct1(v) },
        xAxis: {
          type: 'category',
          data: trend.map((t) => t.date),
          ...axis(p),
          axisLabel: { ...axis(p).axisLabel, formatter: (d: string) => fmt.shortDate(d) },
          splitLine: { show: false },
        },
        yAxis: {
          type: 'value',
          ...axis(p),
          axisLabel: { ...axis(p).axisLabel, formatter: (v: number) => fmt.pct(v) },
        },
        series: [
          {
            name: 'Actual stockout rate',
            type: 'line',
            data: trend.map((t) => t.actual),
            symbolSize: 5,
            lineStyle: { width: 2 },
          },
          {
            name: 'Predicted (mean prob.)',
            type: 'line',
            data: trend.map((t) => t.predicted),
            symbolSize: 5,
            lineStyle: { width: 2, type: 'dashed' },
          },
        ],
      })}
    />
  );
}

export const DRIFT_FEATURES = ['sales_today', 'oos_today', 'available_rate7', 'profile_mean', 'sales_mean7'];

export function DriftChart({ drift, height }: { drift: Report['drift']; height: number }) {
  const feats = DRIFT_FEATURES.filter((f) => drift.some((d) => f in d));
  return (
    <EChart
      height={height}
      deps={[drift]}
      build={(p) => ({
        grid: { left: 8, right: 12, top: 52, bottom: 8, containLabel: true },
        tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => (v == null ? '—' : fmt.dec3(v)) },
        legend: { top: 0, left: 0, textStyle: { color: p.muted } },
        xAxis: {
          type: 'category',
          data: drift.map((d) => d.date),
          ...axis(p),
          axisLabel: { ...axis(p).axisLabel, formatter: (d: string) => fmt.shortDate(d) },
          splitLine: { show: false },
        },
        yAxis: { type: 'value', min: 0, ...axis(p) },
        series: feats.map((f, i) => ({
          name: f,
          type: 'line',
          data: drift.map((d) => (typeof d[f] === 'number' ? (d[f] as number) : null)),
          symbolSize: 4,
          connectNulls: false,
          ...(i === 0
            ? {
                markLine: {
                  silent: true,
                  symbol: 'none',
                  label: { color: p.muted, fontSize: 10, formatter: '{b}', position: 'insideStartTop' },
                  data: [
                    { yAxis: 0.1, name: 'Watch 0.1', lineStyle: { color: p.risk.mid, type: 'dashed' } },
                    {
                      yAxis: 0.25,
                      name: 'Drift 0.25',
                      lineStyle: { color: p.risk.critical, type: 'dashed' },
                    },
                  ],
                },
              }
            : {}),
        })),
      })}
    />
  );
}

export function CalibrationChart({
  bins,
  height,
}: {
  bins: Report['classification']['calibration'];
  height: number;
}) {
  return (
    <EChart
      height={height}
      deps={[bins]}
      build={(p) => ({
        legend: { show: false },
        grid: { left: 8, right: 12, top: 28, bottom: 24, containLabel: true },
        tooltip: {
          trigger: 'item',
          formatter: (o: { value: [number, number] }) =>
            `Predicted ${fmt.pct1(o.value[0])}<br/>Actual ${fmt.pct1(o.value[1])}`,
        },
        xAxis: {
          type: 'value',
          min: 0,
          max: 1,
          name: 'Predicted',
          nameLocation: 'middle',
          nameGap: 24,
          nameTextStyle: { color: p.muted },
          ...axis(p),
        },
        yAxis: {
          type: 'value',
          min: 0,
          max: 1,
          name: 'Actual',
          nameTextStyle: { color: p.muted },
          ...axis(p),
        },
        series: [
          {
            name: 'Perfect',
            type: 'line',
            data: [
              [0, 0],
              [1, 1],
            ],
            symbol: 'none',
            lineStyle: { color: p.border, type: 'dashed' },
            tooltip: { show: false },
          },
          {
            name: 'Model',
            type: 'line',
            data: bins.map((b) => [b.prob, b.actual]),
            symbolSize: 7,
            lineStyle: { width: 2, color: p.series[0] },
            itemStyle: { color: p.series[0] },
          },
        ],
      })}
    />
  );
}

export function PrCurve({ pr, height }: { pr: Report['classification']['pr']; height: number }) {
  return (
    <EChart
      height={height}
      deps={[pr]}
      build={(p) => ({
        legend: { show: false },
        grid: { left: 8, right: 12, top: 28, bottom: 24, containLabel: true },
        tooltip: {
          trigger: 'axis',
          formatter: (o: { value: [number, number] }[]) =>
            `Recall ${fmt.pct1(o[0].value[0])}<br/>Precision ${fmt.pct1(o[0].value[1])}`,
        },
        xAxis: {
          type: 'value',
          min: 0,
          max: 1,
          name: 'Recall',
          nameLocation: 'middle',
          nameGap: 24,
          nameTextStyle: { color: p.muted },
          ...axis(p),
        },
        yAxis: {
          type: 'value',
          min: 0,
          max: 1,
          name: 'Precision',
          nameTextStyle: { color: p.muted },
          ...axis(p),
        },
        series: [
          {
            type: 'line',
            data: pr.map((d) => [d.x, d.y]),
            symbol: 'none',
            areaStyle: { opacity: 0.12 },
            lineStyle: { width: 2, color: p.series[2] },
            itemStyle: { color: p.series[2] },
          },
        ],
      })}
    />
  );
}
