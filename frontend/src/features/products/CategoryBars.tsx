import { useCallback } from 'react';
import type { Eda } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { categoryName, compact, percent } from '../../lib/format';
import type { ChartColors } from '../../lib/theme';

export function CategoryBars({ eda, labels, onSelect }: { eda: Eda; labels: Record<string, string>; onSelect: (category: number) => void }) {
  const rows = eda.profile.categories;
  const option = useCallback((c: ChartColors) => {
    const sorted = [...rows].sort((a, b) => b.oos_rate - a.oos_rate);
    return {
      grid: { left: 8, right: 56, top: 4, bottom: 4, containLabel: true },
      xAxis: axis(c, { type: 'value', show: false }),
      yAxis: axis(c, { type: 'category', inverse: true, data: sorted.map((r) => categoryName(r.first_category_id, labels)), axisLine: { show: false } }),
      tooltip: { formatter: (p: { dataIndex: number }) => {
        const r = sorted[p.dataIndex];
        return `${categoryName(r.first_category_id, labels)}<br/><b>${percent(r.oos_rate, 1)}</b> дней с дефицитом<br/>${compact(r.rows)} наблюдений`;
      } },
      series: [{ type: 'bar', barMaxWidth: 18, data: sorted.map((r) => r.oos_rate), itemStyle: { color: c.series[3], borderRadius: [0, 4, 4, 0] },
        label: { show: true, position: 'right', color: c.ink, formatter: (p: { value: number }) => percent(p.value) } }],
    };
  }, [rows, labels]);
  const order = [...rows].sort((a, b) => b.oos_rate - a.oos_rate);
  return <Chart option={option} height={Math.max(160, rows.length * 30 + 20)} label="Доля дней с дефицитом по категориям"
    onSelect={(i) => onSelect(order[i].first_category_id)} />;
}
