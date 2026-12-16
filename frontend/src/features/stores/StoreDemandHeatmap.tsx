import type { RiskItem } from '@/api/adapters';
import { EChart } from '@/components/EChart';
import { axis } from '@/lib/echartsTheme';
import { fmt, HOURS, label } from '@/lib/format';

/**
 * Product × hour heatmap of risk-weighted expected demand for tomorrow:
 * value = probability × profile[hour]. Uses only /predictions fields (profile is hours 06–21).
 */
export function StoreDemandHeatmap({ items, height }: { items: RiskItem[]; height: number }) {
  const ys = items.map((r) => label.product(r.productId));
  const data: [number, number, number][] = [];
  let max = 0;
  items.forEach((r, y) =>
    r.profile.slice(0, 16).forEach((v, x) => {
      const w = +(v * r.prob).toFixed(4);
      max = Math.max(max, w);
      data.push([x, y, w]);
    }),
  );
  return (
    <EChart
      height={height}
      deps={[data]}
      build={(p) => ({
        legend: { show: false },
        grid: { left: 8, right: 8, top: 8, bottom: 48, containLabel: true },
        tooltip: {
          formatter: (o: { value: [number, number, number] }) =>
            `${ys[o.value[1]]} · ${fmt.hour(HOURS[o.value[0]])}<br/>Risk-weighted demand: <b>${fmt.dec3(o.value[2])}</b>`,
        },
        xAxis: { type: 'category', data: HOURS.map(fmt.hour), ...axis(p), splitLine: { show: false } },
        yAxis: { type: 'category', data: ys, inverse: true, ...axis(p), splitLine: { show: false } },
        visualMap: {
          min: 0,
          max: max || 1,
          orient: 'horizontal',
          left: 'center',
          bottom: 0,
          itemWidth: 10,
          itemHeight: 140,
          calculable: false,
          textStyle: { color: p.muted, fontSize: 11 },
          inRange: { color: [p.surface, p.risk.mid, p.risk.critical] },
          formatter: (v: number) => fmt.dec2(v),
        },
        series: [
          {
            type: 'heatmap',
            data,
            itemStyle: { borderColor: p.surface, borderWidth: 1 },
            emphasis: { itemStyle: { borderColor: p.text } },
          },
        ],
      })}
    />
  );
}
