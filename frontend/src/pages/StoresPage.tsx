import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { usePredictions, useReport } from '@/api/queries';
import { PageHeader } from '@/components/PageHeader';
import { Skeleton } from '@/components/Skeleton';
import { EmptyState, ErrorState } from '@/components/States';
import { RiskBadge } from '@/components/RiskBadge';
import { fmt, label } from '@/lib/format';

/**
 * The API has no store list endpoint. We rank stores that appear in the 200 highest
 * lost-demand items (max allowed limit) and offer direct navigation by store ID.
 */
export function StoresPage() {
  const report = useReport();
  const navigate = useNavigate();
  const [id, setId] = useState('');
  const top = usePredictions({ sort: 'lost_demand', limit: 200 });
  const pStar = report.data?.cost.threshold ?? 0.5;

  const stores = useMemo(() => {
    const m = new Map<
      number,
      { store: number; city: number; items: number; lost: number; maxProb: number }
    >();
    for (const r of top.data?.items ?? []) {
      const s = m.get(r.storeId) ?? { store: r.storeId, city: r.cityId, items: 0, lost: 0, maxProb: 0 };
      s.items += 1;
      s.lost += r.lostDemand;
      s.maxProb = Math.max(s.maxProb, r.prob);
      m.set(r.storeId, s);
    }
    return [...m.values()].sort((a, b) => b.lost - a.lost).slice(0, 24);
  }, [top.data]);

  return (
    <>
      <PageHeader title="Stores" subtitle="Open a store to see its problem products and hourly risk" />
      <form
        className="card mb-4 flex flex-wrap items-end gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (id) navigate(`/stores/${id}`);
        }}
      >
        <div className="w-full max-w-[220px]">
          <label htmlFor="store-id" className="label">
            Store ID
          </label>
          <input
            id="store-id"
            className="input num"
            inputMode="numeric"
            value={id}
            onChange={(e) => setId(e.target.value.replace(/\D/g, ''))}
            placeholder="e.g. 214"
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={!id}>
          Open store
        </button>
      </form>

      <section className="card p-4" aria-labelledby="hot-stores">
        <h2 id="hot-stores" className="text-[15px]">
          Stores with the most lost demand
        </h2>
        <p className="mb-3 text-xs text-muted">From the top 200 items by estimated lost demand</p>
        {top.error ? (
          <ErrorState error={top.error} onRetry={() => void top.refetch()} />
        ) : top.isPending ? (
          <div
            role="status"
            aria-busy="true"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <span className="sr-only">Loading stores…</span>
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-[84px]" />
            ))}
          </div>
        ) : stores.length === 0 ? (
          <EmptyState title="No stores to show" />
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {stores.map((s) => (
              <li key={s.store}>
                <Link
                  to={`/stores/${s.store}`}
                  className="block rounded-md border border-border p-3 transition-colors duration-fast hover:border-accent/50 hover:bg-surface-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{label.store(s.store)}</span>
                    <RiskBadge prob={s.maxProb} pStar={pStar} />
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {label.city(s.city)} · {fmt.int(s.items)} items · lost{' '}
                    <span className="num">{fmt.dec2(s.lost)}</span>
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
