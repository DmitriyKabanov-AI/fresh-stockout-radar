import { EChart } from '@/components/EChart';
import { axis } from '@/lib/echartsTheme';
import { fmt } from '@/lib/format';

const NICE: Record<string, string> = {
  oos_mean7: 'Stockout hours, 7-day mean',
  oos_mean14: 'Stockout hours, 14-day mean',
  oos_today: 'Stockout hours today',
  oos_lag7: 'Stockout hours, same day last week',
  available_rate7: 'In-stock rate, 7 days',
  store_oos_today: 'Store stockouts today',
  product_oos_today: 'Product stockouts today (network)',
  sales_today: 'Sales today',
  sales_lag7: 'Sales, same day last week',
  sales_mean7: 'Sales, 7-day mean',
  sales_mean14: 'Sales, 14-day mean',
  profile_mean: 'Mean hourly demand',
  profile_peak: 'Peak hourly demand',
  discount_today: 'Discount today',
  activity_today: 'Promo activity today',
  holiday_today: 'Holiday',
  temp_today: 'Temperature',
  rain_today: 'Precipitation',
  next_dow: 'Day of week (tomorrow)',
  next_weekend: 'Weekend tomorrow',
  history_days: 'Days of history',
};
export const featureLabel = (f: string) => NICE[f] ?? f.replace(/_/g, ' ');

/** Mean |SHAP| (log-odds) per feature, horizontal bars. */
export function ShapBars({ items, height }: { items: { feature: string; value: number }[]; height: number }) {
  const top = [...items]
    .sort((a, b) => b.value - a.value)
    .slice(0, 10)
    .reverse();
  return (
    <EChart
      height={height}
      deps={[items]}
      build={(p) => ({
        legend: { show: false },
        grid: { left: 8, right: 48, top: 4, bottom: 8, containLabel: true },
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          valueFormatter: (v: number) => fmt.dec3(v),
        },
        xAxis: {
          type: 'value',
          splitNumber: 3,
          ...axis(p),
          axisLabel: { ...axis(p).axisLabel, hideOverlap: true },
        },
        yAxis: {
          type: 'category',
          data: top.map((t) => featureLabel(t.feature)),
          ...axis(p),
          splitLine: { show: false },
        },
        series: [
          {
            name: 'Mean |SHAP|',
            type: 'bar',
            data: top.map((t) => t.value),
            barMaxWidth: 16,
            itemStyle: { color: p.series[1], borderRadius: [0, 3, 3, 0] },
            label: {
              show: true,
              position: 'right',
              color: p.muted,
              fontSize: 11,
              formatter: (o: { value: number }) => fmt.dec2(o.value),
            },
          },
        ],
      })}
    />
  );
}
