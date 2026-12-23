import { Download, RotateCcw } from 'lucide-react';
import { downloadRiskExcel, parseRiskCsv, riskHeaders } from './riskExcel';
import { useEffect, useState } from 'react';
import type { Report, PredictionPage } from '../../api/types';
import { Button, Field } from '../../components/ui';
import { exportUrl, useAnalyticsParams, useAnalyticsLossFactor } from '../../api/client';
import type { PredictionQuery } from '../../api/types';
import { categoryName, cityName, percent, slotTime } from '../../lib/format';

function IdInput({
  label,
  value,
  onCommit,
}: {
  label: string;
  value?: number;
  onCommit: (v?: number) => void;
}) {
  const [text, setText] = useState(value?.toString() ?? '');
  useEffect(() => setText(value?.toString() ?? ''), [value]);
  const commit = () => {
    const next = /^\d+$/.test(text) ? Number(text) : undefined;
    if (value !== next) onCommit(next);
  };
  return (
    <Field label={label}>
      <input
        className="field num"
        inputMode="numeric"
        placeholder="Все"
        value={text}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </Field>
  );
}

export function RiskFilters({
  report,
  query,
  onChange,
  onReset,
}: {
  report: Report;
  query: PredictionQuery;
  onChange: (patch: Record<string, string | number | boolean | undefined>) => void;
  onReset: () => void;
}) {
  const scope = useAnalyticsParams();
  const factor = useAnalyticsLossFactor();
  // Show the model threshold at the slider's 0.1 percentage-point resolution.
  // The alert filter itself still uses the exact server-side threshold.
  const alertRisk = Math.round(report.cost.threshold * 1000) / 1000;
  const filterRisk = query.alerts_only ? alertRisk : (query.min_risk ?? 0);
  const [risk, setRisk] = useState(filterRisk);
  useEffect(() => setRisk(filterRisk), [filterRisk, query.alerts_only]);
  const pick = (value: string) => (value === '' ? undefined : Number(value));
  const commitRisk = (value: number) => {
    if (value !== filterRisk) {
      onChange({ risk: value || undefined, alerts: false });
    }
  };
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  async function exportExcel() {
    setExporting(true);
    setExportError('');
    try {
      const fileName='stockout_' + report.target_date;
      const save=(rows: ReturnType<typeof parseRiskCsv>) => downloadRiskExcel(fileName, factor===1?rows:rows.map((r,i)=>r.map((v,j)=>j!==8?v:i===0?'Потери спроса с закупкой':typeof v==='number'?v*factor:v)));
      const params = { ...query, ...scope, limit: undefined, offset: undefined };
      if (__MOCK__) {
        const { handle } = await import('../../mocks/handlers');
        const page = (await handle('/predictions', { ...params, offset: 0, limit: Infinity })) as PredictionPage;
        save([riskHeaders, ...page.rows.map(r => [
          r.target_date, r.city_id, r.store_id, r.product_id, r.oos_today, r.probability,
          slotTime(r.onset_slot), r.expected_hours, r.lost_demand, r.demand_forecast,
        ])]);
      } else {
        const response = await fetch(exportUrl(params));
        if (!response.ok) throw new Error('Не удалось получить выгрузку (HTTP ' + response.status + ').');
        save(parseRiskCsv(await response.text()));
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Не удалось скачать Excel.');
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className="filters">
      <div className="filter-fields">
        <Field label="Город">
          <select
            className="field"
            value={query.city ?? ''}
            onChange={(e) => onChange({ city: pick(e.target.value), store: undefined })}
          >
            <option value="">Все города</option>
            {report.cities.map((id) => (
              <option key={id} value={id}>
                {cityName(id, report.labels.cities)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Категория">
          <select
            className="field"
            value={query.category ?? ''}
            onChange={(e) => onChange({ category: pick(e.target.value), product: undefined })}
          >
            <option value="">Все категории</option>
            {report.categories.map((id) => (
              <option key={id} value={id}>
                {categoryName(id, report.labels.categories)}
              </option>
            ))}
          </select>
        </Field>
        <IdInput label="Магазин, ID" value={query.store} onCommit={(store) => onChange({ store })} />
        <IdInput label="Товар, ID" value={query.product} onCommit={(product) => onChange({ product })} />
        <Field label="Начало дефицита">
          <select
            className="field"
            value={query.before_slot ?? ''}
            onChange={(e) => onChange({ before_slot: pick(e.target.value) })}
          >
            <option value="">Весь цикл</option>
            {report.day_curve.map((p) => (
              <option key={p.slot} value={p.slot}>
                К {slotTime(p.slot)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Риск от ${percent(risk, 1)}`}>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={risk}
            className="plain-range h-10 min-w-0"
            onChange={(e) => {
              const value = Number(e.target.value);
              setRisk(value);
              if (query.alerts_only) commitRisk(value);
            }}
            onPointerUp={(e) => commitRisk(Number(e.currentTarget.value))}
            onKeyUp={(e) => {
              if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
                commitRisk(Number(e.currentTarget.value));
              }
            }}
          />
        </Field>
        <label className="risk-filter-check flex h-10 cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="plain-range size-4"
            checked={!!query.alerts_only}
            onChange={(e) => {
              if (e.target.checked) {
                setRisk(alertRisk);
                onChange({ alerts: true, risk: undefined });
              } else {
                onChange({ alerts: false });
              }
            }}
          />
          Только предупреждения от {percent(report.cost.threshold, 1)}
        </label>
        <label className="risk-filter-check flex h-10 cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="plain-range size-4" checked={!!query.observed_only} onChange={e=>onChange({observed:e.target.checked,sort:e.target.checked ? "oos_today" : undefined,order:undefined})}/>
          Только фактический дефицит
        </label>
        <div className="risk-filter-buttons">
          <Button onClick={onReset}>
            <RotateCcw size={15} />
            Сбросить
          </Button>
          <Button variant="primary" onClick={exportExcel} disabled={exporting} title="Скачать отфильтрованные позиции в Excel (.xlsx)">
            <Download size={15} />
            {exporting ? 'Загрузка…' : 'Excel'}
          </Button>
        </div>
      </div>
      {exportError && <p role="alert" className="mt-2 text-sm text-beet">{exportError}</p>}
    </div>
  );
}
