import { useCallback } from 'react';
import type { Eda } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { cityName, percent, slotTime } from '../../lib/format';
import type { ChartColors } from '../../lib/theme';

/** Доля пустых полок: город × час, начиная с поставки в 6:00. */
export function CityHeatmap({ eda, labels, onSelect }: { eda: Eda; labels: Record<string, string>; onSelect: (city: number) => void }) {
  const cities = eda.profile.city_hours;
  const option = useCallback((c: ChartColors) => {
    const cells = cities.flatMap((city, y) => Array.from({ length: 24 }, (_, slot) => [slot, y, city.rates[(slot + 6) % 24]]));
    return {
      grid: { left: 8, right: 8, top: 8, bottom: 56, containLabel: true },
      xAxis: axis(c, { type: 'category', data: Array.from({ length: 24 }, (_, i) => slotTime(i)), splitLine: { show: false } }),
      yAxis: axis(c, { type: 'category', inverse: true, data: cities.map((x) => cityName(x.city_id, labels)), splitLine: { show: false } }),
      visualMap: { min: 0, max: Math.max(0.05, ...cells.map((x) => x[2])), orient: 'horizontal', left: 0, bottom: 0, itemHeight: 140, itemWidth: 12,
        text: ['чаще пусто', 'реже'], textStyle: { color: c.muted }, inRange: { color: c.ramp }, calculable: false,
        formatter: (v: number) => percent(v) },
      tooltip: { formatter: (p: { value: [number, number, number] }) =>
        `${cityName(cities[p.value[1]].city_id, labels)}, ${slotTime(p.value[0])}<br/><b>${percent(p.value[2], 1)}</b> полок пусто` },
      series: [{ type: 'heatmap', data: cells, itemStyle: { borderColor: c.surface, borderWidth: 2, borderRadius: 3 },
        emphasis: { itemStyle: { borderColor: c.ink, borderWidth: 2 } } }],
    };
  }, [cities, labels]);
  return <Chart option={option} height={Math.max(260, cities.length * 26 + 90)} label="Доля пустых полок по городам и часам"
    onSelect={(i) => onSelect(cities[Math.floor(i / 24)].city_id)} />;
}
