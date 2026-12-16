import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePredictions, useReport } from '@/api/queries';
import type { SortKey } from '@/api/schemas';
import { DataTable } from '@/components/DataTable';
import { FilterBar, NumberFilter, SelectFilter, ThresholdFilter } from '@/components/FilterBar';
import { PageHeader } from '@/components/PageHeader';
import { Pagination } from '@/components/Pagination';
import { ErrorState } from '@/components/States';
import { productPath, riskColumns, rowLabel } from '@/features/risks/riskColumns';
import { useRiskFilters } from '@/features/risks/useRiskFilters';
import { fmt, label } from '@/lib/format';
import { useDebounced } from '@/lib/useDebounced';

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'probability', label: 'Probability' },
  { value: 'lost_demand', label: 'Lost demand' },
  { value: 'expected_hours', label: 'Expected hours' },
  { value: 'demand_forecast', label: 'Demand forecast' },
];

export function RiskListPage() {
  const report = useReport();
  const navigate = useNavigate();
  const { filters, update, reset, limits } = useRiskFilters();
  const pStar = report.data?.cost.threshold ?? 0.5;
  const threshold = filters.minProb ?? pStar;

  // Local state for fast inputs; URL + request follow after a short debounce.
  const [slider, setSlider] = useState(threshold);
  const [store, setStore] = useState(filters.store);
  useEffect(() => setSlider(threshold), [threshold]);
  useEffect(() => setStore(filters.store), [filters.store]);
  const dSlider = useDebounced(slider, 200);
  const dStore = useDebounced(store, 350);
  useEffect(() => {
    if (Math.abs(dSlider - threshold) > 1e-9)
      update({ minProb: Math.abs(dSlider - pStar) < 0.005 ? null : dSlider.toFixed(2) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dSlider]);
  useEffect(() => {
    if (dStore !== filters.store) update({ store: dStore });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dStore]);

  const q = usePredictions(
    {
      city: filters.city ? Number(filters.city) : undefined,
      category: filters.category ? Number(filters.category) : undefined,
      store: filters.store ? Number(filters.store) : undefined,
      min_risk: Number(threshold.toFixed(4)),
      sort: filters.sort,
      limit: filters.limit,
      offset: filters.offset,
    },
    !!report.data,
  );

  if (report.error && !report.data)
    return (
      <>
        <PageHeader title="Risk list" />
        <div className="card">
          <ErrorState error={report.error} onRetry={() => void report.refetch()} />
        </div>
      </>
    );

  const cities = (report.data?.cities ?? []).map((c) => ({ value: String(c), label: label.city(c) }));
  const categories = (report.data?.categories ?? []).map((c) => ({
    value: String(c),
    label: label.category(c),
  }));

  return (
    <>
      <PageHeader
        title="Risk list"
        subtitle={
          report.data ? (
            <>
              Forecast for {fmt.date(report.data.target_date)} ·{' '}
              <span className="num">{fmt.int(q.data?.total)}</span> items match
            </>
          ) : (
            'Store × product pairs ranked by risk'
          )
        }
      />
      <FilterBar onReset={reset}>
        <SelectFilter
          label="City"
          value={filters.city}
          onChange={(v) => update({ city: v })}
          options={cities}
          allLabel="All cities"
        />
        <NumberFilter label="Store ID" value={store} onChange={setStore} placeholder="Any store" />
        <SelectFilter
          label="Category"
          value={filters.category}
          onChange={(v) => update({ category: v })}
          options={categories}
          allLabel="All categories"
        />
        <ThresholdFilter
          label="Min. probability"
          value={slider}
          onChange={setSlider}
          pStar={pStar}
          onResetToPStar={() => setSlider(pStar)}
        />
      </FilterBar>

      <section className="card mt-4" aria-label="Risk items">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
          <label className="flex items-center gap-2 text-sm text-muted">
            Sort by
            <select
              className="input h-8 w-auto"
              value={filters.sort}
              onChange={(e) => update({ sort: e.target.value })}
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="text-xs">(highest first)</span>
          </label>
          <span className="text-xs text-muted">Lost demand: normalized units, estimate</span>
        </div>
        <DataTable
          caption="Store and product pairs with stockout risk"
          columns={riskColumns(pStar)}
          rows={q.data?.items}
          getRowId={(r) => r.id}
          loading={q.isPending}
          fetching={q.isFetching}
          error={q.error}
          onRetry={() => void q.refetch()}
          sort={filters.sort}
          onSort={(k) => update({ sort: k })}
          onRowClick={(r) => navigate(productPath(r))}
          rowLabel={rowLabel}
          skeletonRows={Math.min(filters.limit, 12)}
        />
        {q.data && q.data.total > 0 && (
          <Pagination
            total={q.data.total}
            limit={filters.limit}
            offset={filters.offset}
            onChange={(o) => update({ offset: o }, false)}
            onLimit={(l) => update({ limit: l })}
            limits={limits}
          />
        )}
      </section>
    </>
  );
}
