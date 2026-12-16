import { EChart } from '@/components/EChart';
import type { HistoryResponse } from '@/api/schemas';
import { axis } from '@/lib/echartsTheme';
import { fmt } from '@/lib/format';

const OPEN_HOURS = 16;

/**
 * Daily sales with stockout-day zones. "Latent demand" is a client-side naive estimate
 * (sales × 16 / in-stock hours); the API does not return a latent-demand series.
 */
export function HistoryChart({ rows, height }: { rows: HistoryResponse['rows']; height: number }) {
  const days = rows.map((r) => r.dt);
  const latent = rows.map((r) => {
    const open = OPEN_HOURS - Math.min(r.stockout_hours, OPEN_HOURS - 1);
    return +(r.observed_sales * (OPEN_HOURS / open)).toFixed(3);
  });
  return (
    <EChart
      height={height}
      deps={[rows]}
      build={(p) => ({
        grid: { left: 8, right: 8, top: 36, bottom: 8, containLabel: true },
        legend: { top: 0, left: 0, textStyle: { color: p.muted } },
        tooltip: {
          trigger: 'axis',
          valueFormatter: (v: number) => fmt.dec2(v),
          axisPointer: { type: 'shadow' },
        },
        xAxis: {
          type: 'category',
          data: days,
          ...axis(p),
          axisLabel: { ...axis(p).axisLabel, formatter: (d: string) => fmt.shortDate(d) },
          splitLine: { show: false },
        },
        yAxis: [
          { type: 'value', ...axis(p) },
          {
            type: 'value',
            min: 0,
            max: 16,
            interval: 4,
            ...axis(p),
            axisLabel: { ...axis(p).axisLabel, formatter: (v: number) => `${v} h` },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: 'Observed sales',
            type: 'bar',
            data: rows.map((r) => r.observed_sales),
            itemStyle: { color: p.series[0], borderRadius: [3, 3, 0, 0] },
            barMaxWidth: 18,
            markArea: {
              silent: true,
              itemStyle: { color: p.zone },
              data: rows.filter((r) => r.stockout_hours > 0).map((r) => [{ xAxis: r.dt }, { xAxis: r.dt }]),
            },
          },
          {
            name: 'Latent demand (naive)',
            type: 'line',
            data: latent,
            symbol: 'none',
            lineStyle: { type: 'dashed', width: 2, color: p.series[3] },
            itemStyle: { color: p.series[3] },
          },
          {
            name: 'Stockout hours',
            type: 'line',
            yAxisIndex: 1,
            step: 'middle',
            data: rows.map((r) => r.stockout_hours),
            symbol: 'none',
            lineStyle: { width: 1.5, color: p.risk.critical },
            itemStyle: { color: p.risk.critical },
          },
        ],
      })}
    />
  );
}
