import { motion } from 'framer-motion';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { usePredictions, useReport } from '@/api/queries';
import { ChartCard } from '@/components/ChartCard';
import { DataTable } from '@/components/DataTable';
import { KpiCard } from '@/components/KpiCard';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, UnavailableState } from '@/components/States';
import { productPath, riskColumns, rowLabel } from '@/features/risks/riskColumns';
import { StoreDemandHeatmap } from '@/features/stores/StoreDemandHeatmap';
import { fmt, label } from '@/lib/format';
import { listVariants } from '@/lib/motion';

export function StoreDetailPage() {
  const { storeId } = useParams();
  const store = Number(storeId);
  const navigate = useNavigate();
  const report = useReport();
  const pStar = report.data?.cost.threshold;
  const valid = Number.isInteger(store) && store >= 0;

  const top = usePredictions({ store, sort: 'lost_demand', limit: 10 }, valid);
  const alerts = usePredictions(
    { store, min_risk: pStar, sort: 'probability', limit: 12 },
    valid && pStar !== undefined,
  );

  if (!valid)
    return (
      <EmptyState
        title="Invalid store ID"
        action={
          <Link className="btn" to="/stores">
            Back to stores
          </Link>
        }
      />
    );
  if (report.error && !report.data)
    return (
      <div className="card">
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      </div>
    );

  const city = top.data?.items[0]?.cityId;
  const notFound = top.data && top.data.total === 0;
  const lostSum = top.data?.items.reduce((a, r) => a + r.lostDemand, 0);
  const heatItems = (alerts.data?.items.length ? alerts.data.items : (top.data?.items ?? [])).slice(0, 12);
  const heatHeight = Math.max(220, heatItems.length * 26 + 70);

  return (
    <>
      <PageHeader
        eyebrow={
          <Link to="/stores" className="hover:text-accent">
            Stores
          </Link>
        }
        title={label.store(store)}
        subtitle={
          city !== undefined
            ? `${label.city(city)} · forecast for ${fmt.date(report.data?.target_date)}`
            : undefined
        }
        actions={
          <Link to={`/risks?store=${store}`} className="btn">
            All items in risk list
          </Link>
        }
      />
      {notFound ? (
        <div className="card">
          <EmptyState title="Store not found in the current forecast">
            Check the store ID. Only stores scored in the latest run are available.
          </EmptyState>
        </div>
      ) : (
        <>
          <motion.dl
            variants={listVariants}
            initial="initial"
            animate="animate"
            className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3"
            aria-label="Store figures"
          >
            <KpiCard
              label="Items scored"
              value={top.data?.total}
              format={fmt.int}
              loading={top.isPending}
              hint="products in this store"
            />
            <KpiCard
              label="Items ≥ P*"
              value={alerts.data?.total}
              format={fmt.int}
              tone="risk"
              loading={alerts.isPending}
              hint={pStar ? `P* = ${fmt.pct1(pStar)}` : undefined}
            />
            <KpiCard
              label="Lost demand, top 10"
              value={lostSum}
              format={fmt.dec2}
              loading={top.isPending}
              hint="normalized units, estimate"
            />
          </motion.dl>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ChartCard
              title="Hour × day stockout heatmap"
              description="Share of hours without stock, last weeks"
              height={heatHeight}
            >
              <UnavailableState>
                The current API has no hourly history endpoint for a store. The data exists in the ClickHouse
                table <code>hourly</code>; an endpoint is needed to show it here.
              </UnavailableState>
            </ChartCard>

            <ChartCard
              title="Tomorrow: risk by hour"
              description="Probability × expected demand per hour (06–21), top items"
              ariaLabel={`Heatmap of risk-weighted expected demand by hour for ${heatItems.length} products in ${label.store(store)}`}
              height={heatHeight}
              loading={top.isPending || alerts.isPending}
              error={top.error ?? alerts.error}
              onRetry={() => {
                void top.refetch();
                void alerts.refetch();
              }}
            >
              <StoreDemandHeatmap items={heatItems} height={heatHeight} />
            </ChartCard>
          </div>

          <section className="card mt-4" aria-labelledby="store-top">
            <header className="px-4 pt-4">
              <h2 id="store-top" className="text-[15px]">
                Top problem products
              </h2>
              <p className="text-xs text-muted">Ranked by estimated lost demand</p>
            </header>
            <DataTable
              caption={`Top products by lost demand in ${label.store(store)}`}
              columns={riskColumns(pStar ?? 0.5, [
                'level',
                'product',
                'category',
                'prob',
                'hours',
                'lost',
                'demand',
              ])}
              rows={top.data?.items}
              getRowId={(r) => r.id}
              loading={top.isPending}
              error={top.error}
              onRetry={() => void top.refetch()}
              onRowClick={(r) => navigate(productPath(r))}
              rowLabel={rowLabel}
            />
          </section>
        </>
      )}
    </>
  );
}
