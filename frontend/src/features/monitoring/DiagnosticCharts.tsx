import { useCallback, useMemo, useState } from 'react';
import type { ModelRow, Report } from '../../api/types';
import { Chart, axis } from '../../components/middle/Chart';
import { Panel, Segmented } from '../../components/ui';
import { formatShort, number, percent } from '../../lib/format';
import { modelColor, type ChartColors } from '../../lib/theme';
import { classificationRates, forecastDays, ksPoints, onsetErrors, probabilityDistribution, thresholdData } from './diagnosticData';

const HEIGHT = 360;
const grid = { left: 24, right: 24, top: 40, bottom: 24, containLabel: true };
const legend = (c: ChartColors) => ({
  type: 'scroll', top: 0, left: 0, right: 0, icon: 'roundRect',
  itemWidth: 14, itemHeight: 4, textStyle: { color: c.ink },
  pageTextStyle: { color: c.muted }, pageIconColor: c.ink,
});
const percentAxis = (c: ChartColors) => ({ color: c.muted, formatter: (v: number) => percent(v), hideOverlap: true });
const probabilityAxis = (c: ChartColors, name: string) => axis(c, {
  type: 'value', min: 0, max: 1, interval: 0.25, name, nameLocation: 'middle',
  nameGap: 28, axisLabel: percentAxis(c),
});
const line = (name: string, color: string, data: (number | null | [number, number | null])[]) => ({
  type: 'line', name, data, showSymbol: false, connectNulls: false,
  lineStyle: { width: 2, color }, itemStyle: { color },
});
const thresholdMarker = (c: ChartColors, threshold: number) => ({
  symbol: 'none', silent: true, animation: false,
  lineStyle: { color: c.muted, type: 'dashed', width: 1 },
  label: { color: c.ink, formatter: 'порог ' + percent(threshold, 1), position: 'insideEndTop' },
  data: [{ xAxis: threshold }],
});

function NoData({ children }: { children: string }) {
  return <div style={{ height: HEIGHT }} className="flex items-center justify-center px-6 text-center text-sm text-muted" role="status">{children}</div>;
}

type DiagnosticKind = 'distribution' | 'ks' | 'threshold';
export function ModelDiagnostics({ report, model }: { report: Report; model: ModelRow }) {
  const [kind, setKind] = useState<DiagnosticKind>('distribution');
  const bins = useMemo(() => probabilityDistribution(model), [model]);
  const sweep = useMemo(() => thresholdData(report, model), [report, model]);
  const ks = useMemo(() => ksPoints(sweep.rows), [sweep]);
  const peak = ks.reduce<number | null>((max, p) => p.ks === null ? max : Math.max(max ?? 0, p.ks), null);
  const rates = useMemo(() => sweep.rows.map(r => ({ threshold: r.threshold, ...classificationRates(r) })), [sweep]);
  const option = useCallback((c: ChartColors) => {
    if (kind === 'distribution') {
      return {
        grid, legend: legend(c),
        xAxis: axis(c, { type: 'category', data: bins.map(b => b.label), name: 'Вероятность дефицита',
          nameLocation: 'middle', nameGap: 28, splitLine: { show: false } }),
        yAxis: axis(c, { type: 'value', min: 0, max: Math.max(0.25, Math.ceil(Math.max(0, ...bins.flatMap(b => [b.positive ?? 0, b.negative ?? 0])) * 4) / 4), axisLabel: percentAxis(c), name: 'Доля внутри класса' }),
        tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => percent(v, 2) },
        series: [
          { type: 'bar', name: 'Факт · наличие', data: bins.map(b => b.negative),
            barMaxWidth: 24, itemStyle: { color: c.series[2], borderRadius: [3, 3, 0, 0] } },
          { type: 'bar', name: 'Факт · дефицит', data: bins.map(b => b.positive),
            barMaxWidth: 24, itemStyle: { color: c.series[0], borderRadius: [3, 3, 0, 0] } },
        ],
      };
    }
    const approx = sweep.approximate;
    if (kind === 'ks') {
      return {
        grid, legend: legend(c), xAxis: probabilityAxis(c, 'Порог вероятности'),
        yAxis: axis(c, { type: 'value', min: 0, max: 1, interval: 0.25, axisLabel: percentAxis(c), name: 'Доля с p ниже порога' }),
        tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => percent(v, 2) },
        series: [
          { ...line('Наличие', c.series[2], ks.map(p => [p.threshold, p.negative])),
            step: approx ? 'end' : false, markLine: thresholdMarker(c, report.cost.threshold) },
          { ...line('Дефицит', c.series[0], ks.map(p => [p.threshold, p.positive])), step: approx ? 'end' : false },
          { ...line('KS · разность', c.series[1], ks.map(p => [p.threshold, p.ks])), step: approx ? 'end' : false },
        ],
      };
    }
    return {
      grid, legend: legend(c), xAxis: probabilityAxis(c, 'Порог вероятности'),
      yAxis: axis(c, { type: 'value', min: rates.some(r => r.mcc < 0) ? -1 : 0, max: 1, splitNumber: 4 }),
      tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => number(v, 3) },
      series: [
        { ...line('Recall', c.series[0], rates.map(r => [r.threshold, r.recall])),
          step: approx ? 'end' : false, markLine: thresholdMarker(c, report.cost.threshold) },
        { ...line('Precision', c.series[2], rates.map(r => [r.threshold, r.precision])), step: approx ? 'end' : false },
        { ...line('Specificity', c.series[1], rates.map(r => [r.threshold, r.specificity])), step: approx ? 'end' : false },
        { ...line('F1', c.series[3], rates.map(r => [r.threshold, r.f1])), step: approx ? 'end' : false },
        { ...line('MCC', modelColor('sgd', c), rates.map(r => [r.threshold, r.mcc])), step: approx ? 'end' : false },
      ],
    };
  }, [bins, kind, ks, rates, report.cost.threshold, sweep.approximate]);
  const available = kind === 'distribution' ? bins.some(b => b.positive !== null || b.negative !== null)
    : kind === 'ks' ? peak !== null : rates.length > 0;
  const label = kind === 'distribution' ? 'Распределение вероятностей по фактическим классам'
    : kind === 'ks' ? 'KS curve: накопленные доли классов' : 'Метрики классификации от порога';
  const detail = kind === 'distribution' ? 'Доли нормированы внутри каждого класса; группы распределены по средней вероятности.'
    : sweep.approximate ? 'Приближённо по сохранённым группам калибровочного графика, без индивидуальных вероятностей.'
    : 'По сохранённой сетке порогов ML Test рабочей модели.';
  return (
    <Panel title="Диагностика модели" note={model.name + ' · ML Test'}>
      <div className="curve-tools mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Вид диагностики" value={kind} onChange={setKind} options={[
          { value: 'distribution', label: 'Распределение' }, { value: 'ks', label: 'KS curve' },
          { value: 'threshold', label: 'Метрики от порога' },
        ]} />
        {kind === 'ks' && peak !== null && <span className="num text-sm text-muted">KS{ sweep.approximate ? ' ≈' : ' ·'} {number(peak, 4)}</span>}
      </div>
      {available ? <Chart option={option} height={HEIGHT} label={label} />
        : <NoData>Для выбранной модели соответствующие данные не сохранены в отчёте.</NoData>}
      {available && <p className="mt-2 text-xs text-muted">{detail}</p>}
    </Panel>
  );
}

type ForecastKind = 'horizon' | 'actual' | 'onset';
export function ForecastQuality({ report, model }: { report: Report; model: ModelRow }) {
  const [kind, setKind] = useState<ForecastKind>('horizon');
  const days = useMemo(() => forecastDays(report, model), [report, model]);
  const onset = useMemo(() => onsetErrors(report), [report]);
  const available = kind === 'horizon' ? days.some(d => d.rates !== null)
    : kind === 'actual' ? days.some(d => d.actual !== null && d.predicted !== null) : onset.length > 0;
  const option = useCallback((c: ChartColors) => {
    if (kind === 'onset') {
      return {
        grid: { left: 8, right: 48, top: 8, bottom: 24, containLabel: true },
        xAxis: axis(c, { type: 'value', min: 0, name: 'MAE, ч', nameLocation: 'middle', nameGap: 28 }),
        yAxis: axis(c, { type: 'category', data: onset.map(r => r.name), inverse: true, axisLine: { show: false },
          axisLabel: { color: c.ink, fontSize: 11, width: 145, overflow: 'truncate' } }),
        tooltip: { trigger: 'item', valueFormatter: (v: number) => number(v, 2) + ' ч' },
        series: [{ type: 'bar', name: 'MAE начала дефицита', barMaxWidth: 18,
          data: onset.map(r => ({ value: r.mae, itemStyle: {
            color: r.key === '__onset_reference__' ? c.muted : modelColor(r.key, c),
            opacity: r.key === model.key || r.key === '__onset_reference__' ? 1 : 0.65,
            borderRadius: [0, 4, 4, 0],
          } })),
          label: { show: true, position: 'right', color: c.muted, fontSize: 11,
            formatter: (p: { value: number }) => number(p.value, 2) } }],
      };
    }
    const horizon = kind === 'horizon';
    return {
      grid, legend: legend(c),
      xAxis: axis(c, { type: 'category', data: days.map(d => horizon ? String(d.horizon) : d.date ? formatShort(d.date) : 'День ' + d.horizon),
        name: horizon ? 'Дней от даты отсечения' : 'Дата прогноза', nameLocation: 'middle', nameGap: 28,
        splitLine: { show: false } }),
      yAxis: axis(c, { type: 'value', min: 0, max: 1, interval: 0.25, axisLabel: percentAxis(c) }),
      tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => percent(v, 1) },
      series: horizon ? [
        line('Accuracy', c.series[3], days.map(d => d.rates?.accuracy ?? null)),
        line('Recall', c.series[0], days.map(d => d.rates?.recall ?? null)),
        line('Precision', c.series[2], days.map(d => d.rates?.precision ?? null)),
        line('Specificity', c.series[1], days.map(d => d.rates?.specificity ?? null)),
      ] : [
        line('Прогноз · средний риск', c.series[0], days.map(d => d.actual !== null && d.predicted !== null ? d.predicted : null)),
        line('Факт · доля дефицита', c.series[3], days.map(d => d.actual !== null && d.predicted !== null ? d.actual : null)),
      ],
    };
  }, [days, kind, model.key, onset]);
  const version = report.holdout?.refit && model.kind !== 'baseline'
    ? model.key === report.holdout.refit.champion ? ' · после повторного обучения' : ' · исходная модель' : '';
  const note = kind === 'onset' ? 'ML Test · сравнение моделей по MAE'
    : model.name + ' · ' + (report.holdout?.refit ? 'закрытый месяц' : 'проверочный период') + version;
  const detail = kind === 'onset'
    ? 'Средняя абсолютная ошибка часа начала при фактическом дефиците. Разбивка ошибки по часам в отчёте не сохранена.'
    : kind === 'horizon'
      ? 'Дневные метрики при рабочем пороге, только прогнозы с известным фактом. ROC-AUC по дням не сохранён.'
      : 'Средний риск и фактическая доля дефицита сравниваются на одних и тех же парах «магазин и товар».';
  return (
    <Panel title="Качество прогнозирования" note={note}>
      <div className="curve-tools mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Вид качества прогноза" value={kind} onChange={setKind} options={[
          { value: 'horizon', label: 'Горизонт 1–30' }, { value: 'actual', label: 'Прогноз / факт' },
          { value: 'onset', label: 'Ошибка часа начала' },
        ]} />
      </div>
      {available ? <Chart option={option} height={HEIGHT} label={kind === 'horizon' ? 'Качество по горизонту прогнозирования'
        : kind === 'actual' ? 'Средний риск и фактическая доля дефицита по дням' : 'MAE часа начала дефицита по моделям'} />
        : <NoData>Для этого вида графика нет сохранённых результатов.</NoData>}
      {available && <p className="mt-2 text-xs text-muted">{detail}</p>}
    </Panel>
  );
}
