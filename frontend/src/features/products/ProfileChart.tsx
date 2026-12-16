import { EChart } from '@/components/EChart';
import { axis } from '@/lib/echartsTheme';
import { fmt, HOURS } from '@/lib/format';

/** Tomorrow's expected hourly demand (profile, hours 06–21) from /predictions. */
export function ProfileChart({ profile, height }: { profile: number[]; height: number }) {
  return (
    <EChart
      height={height}
      deps={[profile]}
      build={(p) => ({
        legend: { show: false },
        grid: { left: 8, right: 8, top: 16, bottom: 8, containLabel: true },
        tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmt.dec3(v) },
        xAxis: { type: 'category', data: HOURS.map(fmt.hour), ...axis(p), splitLine: { show: false } },
        yAxis: { type: 'value', ...axis(p) },
        series: [
          {
            name: 'Expected demand',
            type: 'bar',
            data: profile.slice(0, 16),
            barMaxWidth: 22,
            itemStyle: { color: p.series[0], borderRadius: [3, 3, 0, 0] },
          },
        ],
      })}
    />
  );
}
