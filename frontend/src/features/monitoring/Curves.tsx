import { useCallback, useState } from 'react';
import type { ModelRow } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { Segmented } from '../../components/ui';
import { number, percent } from '../../lib/format';
import { modelColor, type ChartColors } from '../../lib/theme';

type Kind = 'roc' | 'pr' | 'calibration';
const NAMES = {
  roc: ['Доля ложных тревог', 'Доля найденных дефицитов'],
  pr: ['Доля найденных дефицитов', 'Доля сбывшихся предупреждений'],
  calibration: ['Предсказанная вероятность', 'Фактическая частота'],
};

/** Выбранная модель выделена, остальные приглушены. */
export function Curves({ models, selected }: { models: ModelRow[]; selected: string }) {
  const [kind, setKind] = useState<Kind>('roc');
  const option = useCallback((c: ChartColors) => {
    const trained = models.filter((m) => m.curves).sort((a, b) => a.key.localeCompare(b.key));
    const [x, y] = NAMES[kind];
    const unit = { type: 'value', min: 0, max: 1, interval: 0.25 };
    const label = { color: c.muted, formatter: (v: number) => percent(v) };
    return {
      grid: { left: 24, right: 24, top: 40, bottom: 24, containLabel: true },
      legend: { type: 'scroll', top: 0, left: 0, right: 0, pageTextStyle: { color: c.muted }, pageIconColor: c.ink, icon: 'roundRect', itemWidth: 14, itemHeight: 4, textStyle: { color: c.ink }, data: trained.map((m) => m.name) },
      xAxis: axis(c, { ...unit, name: x, nameLocation: 'middle', nameGap: 28, axisLabel: label }),
      yAxis: axis(c, { ...unit, name: y, nameLocation: 'middle', nameGap: 38, axisLabel: label }),
      tooltip: { trigger: 'item', formatter: (p: { seriesName: string; value: [number, number] }) =>
        `${p.seriesName}<br/>${x}: <b>${percent(p.value[0], 1)}</b><br/>${y}: <b>${percent(p.value[1], 1)}</b>` },
      series: [
        ...trained.map((m) => {
          const color = modelColor(m.key, c);
          const active = m.key === selected;
          const data = kind === 'calibration' ? m.curves!.calibration.map((b) => [b.prob, b.actual]) : m.curves![kind];
          return { type: 'line', name: m.name, data, showSymbol: kind === 'calibration', symbol: 'circle', symbolSize: active ? 9 : 6,
            z: active ? 5 : 2, triggerEvent: true, itemStyle: { color, opacity: active ? 1 : 0.35 },
            lineStyle: { color, width: active ? 3 : 1.5, opacity: active ? 1 : 0.4 } };
        }),
        ...(kind === 'pr' ? [] : [{ type: 'line', name: 'Ориентир', silent: true, data: [[0, 0], [1, 1]], showSymbol: false, lineStyle: { color: c.muted, type: 'dashed', width: 1 } }]),
      ],
    };
  }, [models, selected, kind]);
  const m = models.find((x) => x.key === selected);
  return (
    <>
      <div className="curve-tools mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Вид графика" value={kind} onChange={setKind} options={[
          { value: 'roc', label: 'ROC' }, { value: 'pr', label: 'Precision–recall' }, { value: 'calibration', label: 'Калибровка' }]} />
        {m && <p className="num text-sm text-muted">{m.name}: {kind === 'roc' ? `ROC-AUC ${number(m.metrics.roc_auc, 4)}`
          : kind === 'pr' ? `AP ${number(m.metrics.average_precision, 4)}` : `ECE ${number(m.metrics.ece, 4)}`}</p>}
      </div>
      <Chart option={option} height={360} label={`${NAMES[kind][1]} по ${NAMES[kind][0].toLowerCase()}`} />
    </>
  );
}
