import { useCallback } from 'react';
import type { Eda } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { cityName, percent, slotTime } from '../../lib/format';
import type { ChartColors } from '../../lib/theme';

/** Доля пустых полок: город × час, начиная с поставки в 6:00. */
export function CityHeatmap({
  eda,
  labels,
  selected,
  onSelect,
}: {
  eda: Eda;
  labels: Record<string, string>;
  selected?: number;
  onSelect: (city: number) => void;
}) {
  const cities = eda.profile.city_hours;
  const option = useCallback(
    (c: ChartColors) => {
      const cells = cities.flatMap((city, y) =>
        Array.from({ length: 24 }, (_, slot) => [slot, y, city.rates[(slot + 6) % 24]]),
      );
      const max = Math.max(0.05, ...cells.map((x) => x[2]));
      return {
        grid: { left: 8, right: 8, top: 8, bottom: 56, containLabel: true },
        xAxis: axis(c, {
          type: 'category',
          data: Array.from({ length: 24 }, (_, i) => slotTime(i)),
          splitLine: { show: false },
        }),
        yAxis: axis(c, {
          type: 'category',
          inverse: true,
          data: cities.map((x) => ({
            value: cityName(x.city_id, labels),
            textStyle: x.city_id === selected ? { color: c.ink, fontWeight: 'bold' } : undefined,
          })),
          axisLabel: { width: 82, overflow: 'truncate', fontSize: 11, color: c.muted },
          splitLine: { show: false },
        }),
        visualMap: {
          min: 0,
          max,
          orient: 'horizontal',
          left: 'center',
          bottom: 0,
          itemHeight: 114,
          itemWidth: 12,
          text: [percent(max, 1), '0%'],
          textStyle: { color: c.muted },
          inRange: { color: c.ramp },
          calculable: false,
          formatter: (v: number) => percent(v),
        },
        tooltip: {
          renderMode: 'richText',
          formatter: (p: { value: [number, number, number] }) =>
            `${cityName(cities[p.value[1]].city_id, labels)}, ${slotTime(p.value[0])}\n${percent(p.value[2], 1)} полок пусто`,
        },
        series: [
          {
            type: 'heatmap',
            data: cells,
            itemStyle: { borderColor: c.surface, borderWidth: 2, borderRadius: 3 },
            emphasis: { itemStyle: { borderColor: c.ink, borderWidth: 2 } },
          },
        ],
      };
    },
    [cities, labels, selected],
  );
  return (
    <Chart
      option={option}
      height={Math.max(260, cities.length * 26 + 90)}
      label="Доля пустых полок по городам и часам"
      onSelect={(i) => {
        const city = cities[Math.floor(i / 24)];
        if (city) onSelect(city.city_id);
      }}
    />
  );
}
