import { useEffect, useState } from 'react';
import type { Report } from '../../api/types';
import { Button, Field, buttonClass, ripple } from '../../components/ui';
import { exportUrl } from '../../api/client';
import type { PredictionQuery } from '../../api/types';
import { categoryName, cityName, percent } from '../../lib/format';

function IdInput({ label, value, onCommit }: { label: string; value?: number; onCommit: (v?: number) => void }) {
  const [text, setText] = useState(value?.toString() ?? '');
  useEffect(() => setText(value?.toString() ?? ''), [value]);
  const commit = () => onCommit(/^\d+$/.test(text) ? Number(text) : undefined);
  return (
    <Field label={label}>
      <input className="field num w-28" inputMode="numeric" placeholder="все" value={text}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ''))} onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </Field>
  );
}

export function RiskFilters({ report, query, onChange, onReset }: {
  report: Report; query: PredictionQuery;
  onChange: (patch: Record<string, string | number | boolean | undefined>) => void; onReset: () => void;
}) {
  const [risk, setRisk] = useState(query.min_risk ?? 0);
  useEffect(() => setRisk(query.min_risk ?? 0), [query.min_risk]);
  const pick = (value: string) => (value === '' ? undefined : Number(value));
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label="Город">
        <select className="field" value={query.city ?? ''} onChange={(e) => onChange({ city: pick(e.target.value) })}>
          <option value="">Все города</option>
          {report.cities.map((id) => <option key={id} value={id}>{cityName(id, report.labels.cities)}</option>)}
        </select>
      </Field>
      <Field label="Категория">
        <select className="field" value={query.category ?? ''} onChange={(e) => onChange({ category: pick(e.target.value) })}>
          <option value="">Все категории</option>
          {report.categories.map((id) => <option key={id} value={id}>{categoryName(id, report.labels.categories)}</option>)}
        </select>
      </Field>
      <IdInput label="Магазин, ID" value={query.store} onCommit={(store) => onChange({ store })} />
      <IdInput label="Товар, ID" value={query.product} onCommit={(product) => onChange({ product })} />
      <Field label={`Риск от ${percent(risk)}`}>
        <input type="range" min={0} max={0.95} step={0.05} value={risk} className="plain-range h-10 w-36"
          onChange={(e) => setRisk(Number(e.target.value))}
          onPointerUp={() => onChange({ risk: risk || undefined })} onKeyUp={() => onChange({ risk: risk || undefined })} />
      </Field>
      <label className="flex h-10 cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" className="plain-range size-4" checked={!!query.alerts_only}
          onChange={(e) => onChange({ alerts: e.target.checked })} />
        Только выше порога {percent(report.cost.threshold)}
      </label>
      <div className="ml-auto flex gap-2">
        <Button onClick={onReset}>Сбросить</Button>
        {__MOCK__
          ? <Button disabled title="Выгрузка работает с подключённым API">Скачать CSV</Button>
          : <a href={exportUrl({ ...query, limit: undefined, offset: undefined })} onPointerDown={ripple} className={buttonClass('primary')}>Скачать CSV</a>}
      </div>
    </div>
  );
}
