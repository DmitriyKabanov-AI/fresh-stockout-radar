import { useCallback, useState } from 'react';
import { Panel, Facts } from '../../components/ui';
import { Chart, axis } from '../../components/middle/Chart';
import type { Holdout, ModelRow } from '../../api/types';
import type { ChartColors } from '../../lib/theme';
import { formatFull, formatShort, number, percent } from '../../lib/format';

export function HoldoutPanel({ holdout, models, championKey }: {
  holdout: Holdout;
  models: ModelRow[];
  championKey: string;
}) {
  // The monthly forecast has its own selection. ML Test controls must not change it.
  const [selectedKey, setSelectedKey] = useState(championKey);
  const withForecast = models.filter(m => holdout.daily_by_model[m.key]?.length || m.forecast_metrics);
  const choices = withForecast.length ? withForecast : models;
  const active = choices.find(m => m.key === selectedKey)
    ?? choices.find(m => m.key === championKey) ?? choices[0];
  const rows = holdout.daily_by_model[active.key] ?? [];
  const monthly = active.forecast_metrics;
  const version = !holdout.refit ? '' : active.kind === 'baseline' ? ' · базовое правило'
    : active.key === holdout.refit.champion ? ' · рабочая модель после повторного обучения' : ' · исходная модель';
  const option = useCallback((c: ChartColors) => ({
    grid: {left: 10, right: 12, top: 38, bottom: 8, containLabel: true},
    legend: {top: 0, left: 0, textStyle: {color:c.muted}},
    xAxis: axis(c,{type:'category',data:rows.map(r=>formatShort(r.date)),splitLine:{show:false}}),
    yAxis: axis(c,{type:'value',min:0}),
    tooltip: {trigger:'axis',valueFormatter:(v:number)=>number(v,1)},
    series:[
      {type:'line',name:'Ожидание ML / правила',data:rows.map(r=>r.matched_expected),symbol:'none',lineStyle:{width:3,color:c.series[0]},itemStyle:{color:c.series[0]}},
      {type:'line',name:'Факт',data:rows.map(r=>r.actual),symbol:'circle',symbolSize:4,lineStyle:{width:2,color:c.series[3]},itemStyle:{color:c.series[3]}},
    ],
  }),[rows]);
  return <Panel title="Закрытый месяц · прогноз и факт" note={active.name+version+' · прогнозы на все 30 дней сделаны по снимку на '+formatFull(holdout.origin)+(holdout.evaluation_through?' · Факт проверен до '+formatFull(holdout.evaluation_through):'')}
    action={<label className="flex items-center gap-2 min-w-0 max-w-full text-sm text-muted">
      <span>Модель</span>
      <select className="field w-60 flex-1" aria-label="Модель закрытого месяца"
        value={active.key} onChange={event => setSelectedKey(event.target.value)}>
        {choices.map(model => <option key={model.key} value={model.key}>{model.name}</option>)}
      </select>
    </label>}>
    <Facts className="grid-cols-2 lg:grid-cols-4" items={[
      ['Дата отсечения',formatFull(holdout.origin)],
      [holdout.refit ? 'Прогноз' : 'Test',formatShort(holdout.first)+' – '+formatShort(holdout.last)],
      ['Прогнозов',number(holdout.planned)],
      ['С известным фактом',number(holdout.evaluated),holdout.planned?percent(holdout.evaluated/holdout.planned,1):'—'],
    ]}/>
    {monthly && <div className="pill-row num mt-3" aria-label="Итоги прогноза за месяц">
      <span className="pill">Accuracy · {percent(monthly.accuracy, 1)}</span>
      <span className="pill">Cost / 1000 · {number(monthly.cost_per_1000, 2)}</span>
      <span className="pill mint">Верно · {number(monthly.tp + monthly.tn)}</span>
      <span className="pill amber">Ложных тревог · {number(monthly.fp)}</span>
      <span className="pill amber">Пропущено случаев дефицита · {number(monthly.fn)}</span>
    </div>}
    <div className="mt-4"><Chart option={option} label="Закрытый месяц: прогноз и фактический дефицит" height={285}/></div>
    <p className="text-xs text-muted my-3">Сравнение по парам «магазин и товар» с известным фактом. Пропуски остаются в прогнозе и исключаются из метрик. Звезда отмечает лидера Test. Рабочая модель выбрана на этапе Selection.</p>
    <div className="max-h-[440px] overflow-auto"><table className="w-full min-w-[790px] text-sm num" aria-label="Результаты закрытого месяца по дням">
      <thead className="sticky top-0 bg-surface"><tr>{['Дата','День','С фактом / всего','Прогноз*','Факт','Accuracy','TP','FP','FN','TN','Cost / 1000'].map((h,i)=><th key={h} className={'th border-b border-line '+(i?'text-right':'text-left')}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(r=><tr key={r.date} className="border-b border-line/60 hover:bg-sunken">
        <td className="td whitespace-nowrap">{formatShort(r.date)}</td><td className="td text-right">{r.horizon}</td>
        <td className="td text-right whitespace-nowrap">{number(r.n)} / {number(r.forecasts)}</td>
        <td className="td text-right">{number(r.matched_expected,1)}</td><td className="td text-right font-semibold">{number(r.actual)}</td>
        <td className="td text-right">{percent(r.accuracy,1)}</td>{[r.tp,r.fp,r.fn,r.tn].map((n,i)=><td key={i} className="td text-right">{number(n)}</td>)}
        <td className="td text-right">{number(r.cost_per_1000,1)}</td>
      </tr>)}</tbody>
    </table></div>
    <p className="mt-3 text-xs text-muted">* Сумма вероятностей только на позициях с известным фактом. Для сравнения моделей калибровка проходила {formatShort(holdout.calibration_parts.fit.start)}–{formatShort(holdout.calibration_parts.fit.end)}, выбор модели — {formatShort(holdout.calibration_parts.selection.start)}–{formatShort(holdout.calibration_parts.selection.end)}.
      {holdout.refit && active.key === holdout.refit.champion && <> Для прогноза повторная калибровка проходила {formatShort(holdout.refit.calibration.start)}–{formatShort(holdout.refit.calibration.end)}.</>}</p>
  </Panel>;
}
