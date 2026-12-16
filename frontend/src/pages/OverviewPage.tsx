import { motion } from 'framer-motion';
import { Link, useNavigate } from 'react-router-dom';
import { toKpis } from '@/api/adapters';
import { usePredictions, useReport } from '@/api/queries';
import { DataTable } from '@/components/DataTable';
import { KpiCard } from '@/components/KpiCard';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState } from '@/components/States';
import { CityRiskList } from '@/features/risks/CityRiskList';
import { productPath, riskColumns, rowLabel } from '@/features/risks/riskColumns';
import { fmt } from '@/lib/format';
import { listVariants } from '@/lib/motion';

export function OverviewPage() {
  const report = useReport();
  const navigate = useNavigate();
  const top = usePredictions({ sort: 'probability', limit: 10 });
  const k = report.data ? toKpis(report.data) : undefined;
  const pStar = k?.pStar ?? 0.5;

  if (report.error && !report.data)
    return (
      <>
        <PageHeader title="Overview" />
        <div className="card">
          <ErrorState error={report.error} onRetry={() => void report.refetch()} />
        </div>
      </>
    );

  return (
    <>
      <PageHeader
        title="Overview"
        subtitle={
          k ? (
            <>
              Next-day stockout risk for {fmt.date(k.targetDate)} · model {k.modelVersion}
            </>
          ) : (
            'Next-day stockout risk by store and product'
          )
        }
      />

      <motion.dl
        variants={listVariants}
        initial="initial"
        animate="animate"
        aria-label="Key figures"
        className="-mx-4 mb-6 flex snap-x gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0 xl:grid-cols-5 [&>*]:shrink-0 [&>*]:basis-[70%] [&>*]:snap-start sm:[&>*]:basis-[42%] md:[&>*]:basis-auto"
      >
        <KpiCard
          label="Stores"
          value={k?.stores}
          format={fmt.int}
          hint="scored for tomorrow"
          loading={report.isPending}
        />
        <KpiCard
          label="Products"
          value={k?.products}
          format={fmt.int}
          hint={k ? `${fmt.int(k.pairs)} store × product pairs` : undefined}
          loading={report.isPending}
        />
        <KpiCard
          label="At-risk items"
          value={k?.alerts}
          format={fmt.int}
          tone="risk"
          hint={k ? `probability ≥ P* (${fmt.pct1(k.pStar)})` : undefined}
          loading={report.isPending}
        />
        <KpiCard
          label="Expected stockout hours"
          value={k?.expectedHours}
          format={fmt.int}
          hint="sum over all pairs, 06–21"
          loading={report.isPending}
        />
        <KpiCard
          label="Lost demand (est.)"
          value={k?.lostDemand}
          format={fmt.dec1}
          hint="normalized units, proxy"
          loading={report.isPending}
        />
      </motion.dl>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section className="card" aria-labelledby="top10">
          <header className="flex items-center justify-between gap-2 px-4 pt-4">
            <div>
              <h2 id="top10" className="text-[15px]">
                Top 10 risks tomorrow
              </h2>
              <p className="text-xs text-muted">Highest stockout probability across all stores</p>
            </div>
            <Link to="/risks" className="whitespace-nowrap text-sm font-medium text-accent hover:underline">
              View all
            </Link>
          </header>
          <div className="mt-2">
            <DataTable
              caption="Top 10 store and product pairs by stockout probability"
              columns={riskColumns(pStar, ['level', 'store', 'product', 'city', 'prob', 'hours', 'lost'])}
              rows={top.data?.items}
              getRowId={(r) => r.id}
              loading={top.isPending}
              error={top.error}
              onRetry={() => void top.refetch()}
              onRowClick={(r) => navigate(productPath(r))}
              rowLabel={rowLabel}
              dense
            />
          </div>
        </section>

        <section className="card p-4" aria-labelledby="cities">
          <h2 id="cities" className="text-[15px]">
            Cities by risk
          </h2>
          <p className="mb-3 text-xs text-muted">Share of items at or above P*, alert count</p>
          <CityRiskList
            cities={report.data?.cities ?? []}
            pStar={k?.pStar}
            runId={report.data?.run_id}
            overall={k && k.pairs ? k.alerts / k.pairs : 0}
          />
        </section>
      </div>

      <section
        className="card mt-4 flex flex-wrap items-center justify-between gap-3 p-4"
        aria-labelledby="threshold"
      >
        <div>
          <h2 id="threshold" className="text-[15px]">
            Decision threshold
          </h2>
          <p className="text-sm text-muted">
            {k && report.data ? (
              <>
                P* = FP / (FP + FN) = {fmt.int(report.data.cost.fp)} / ({fmt.int(report.data.cost.fp)} +{' '}
                {fmt.int(report.data.cost.fn)}) ={' '}
                <span className="num font-semibold text-text">{fmt.dec3(k.pStar)}</span>. A missed stockout
                costs {fmt.int(report.data.cost.fn / report.data.cost.fp)}× a false alert.
              </>
            ) : (
              'Loading…'
            )}
          </p>
        </div>
        <Link to="/monitoring" className="btn">
          Model quality
        </Link>
      </section>
    </>
  );
}
