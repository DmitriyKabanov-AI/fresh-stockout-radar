import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useHistory, usePredictions, useReport } from '@/api/queries';
import { ChartCard } from '@/components/ChartCard';
import { PageHeader } from '@/components/PageHeader';
import { RiskBadge } from '@/components/RiskBadge';
import { Segmented } from '@/components/Segmented';
import { Skeleton } from '@/components/Skeleton';
import { EmptyState, ErrorState, UnavailableState } from '@/components/States';
import { HistoryChart } from '@/features/products/HistoryChart';
import { ProfileChart } from '@/features/products/ProfileChart';
import { ShapBars } from '@/features/products/ShapBars';
import { fmt, label } from '@/lib/format';

const DAY_OPTIONS = [14, 28, 56, 90].map((d) => ({ value: d, label: `${d}d` }));

export function ProductDetailPage() {
  const { storeId, productId } = useParams();
  const store = Number(storeId);
  const product = Number(productId);
  const [days, setDays] = useState(28);
  const report = useReport();
  const valid = Number.isInteger(store) && Number.isInteger(product);
  const pred = usePredictions({ store, product, limit: 1 }, valid);
  const history = useHistory(store, product, days);
  const item = pred.data?.items[0];
  const pStar = report.data?.cost.threshold ?? 0.5;

  if (!valid)
    return (
      <EmptyState
        title="Invalid link"
        action={
          <Link className="btn" to="/risks">
            Back to risk list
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

  return (
    <>
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link to="/stores" className="hover:text-accent">
              Stores
            </Link>{' '}
            /{' '}
            <Link to={`/stores/${store}`} className="hover:text-accent">
              {label.store(store)}
            </Link>
          </nav>
        }
        title={label.product(product)}
        subtitle={
          item
            ? `${label.category(item.categoryId)} · ${label.city(item.cityId)} · forecast for ${fmt.date(item.targetDate)}`
            : undefined
        }
        actions={item && <RiskBadge prob={item.prob} pStar={pStar} size="md" />}
      />

      {pred.data && !item ? (
        <div className="card">
          <EmptyState title="No forecast for this pair">
            This store × product pair is not in the latest run.
          </EmptyState>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <section className="card p-4 xl:col-span-1" aria-labelledby="pred">
            <h2 id="pred" className="text-[15px]">
              Prediction
            </h2>
            {pred.error ? (
              <ErrorState error={pred.error} onRetry={() => void pred.refetch()} />
            ) : !item ? (
              <div role="status" aria-busy="true" className="mt-3 space-y-3">
                <span className="sr-only">Loading prediction…</span>
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-5" />
                ))}
              </div>
            ) : (
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <Stat k="Stockout probability" v={fmt.pct1(item.prob)} strong />
                <Stat k="Threshold P*" v={fmt.pct1(pStar)} />
                <Stat k="Expected stockout hours" v={fmt.hours(item.expectedHours)} />
                <Stat k="Hours if stockout" v={fmt.hours(item.conditionalHours)} />
                <Stat k="Lost demand (est.)" v={fmt.dec3(item.lostDemand)} />
                <Stat k="Demand forecast" v={fmt.dec2(item.demandForecast)} />
                <Stat k="Sales today" v={fmt.dec2(item.salesToday)} />
                <Stat k="Stockout hours today" v={fmt.int(item.oosToday)} />
                <Stat k="Days of history" v={fmt.int(item.historyDays)} />
                <Stat
                  k="Decision"
                  v={item.prob >= pStar ? 'Alert: restock' : 'No action'}
                  strong={item.prob >= pStar}
                />
              </dl>
            )}
          </section>

          <ChartCard
            className="xl:col-span-2"
            title="Daily sales and stockouts"
            description="Shaded days had stockout hours. Dashed line: naive latent demand, computed in the browser."
            ariaLabel={`Daily observed sales and stockout hours for ${label.product(product)} in ${label.store(store)}, last ${days} days`}
            height={300}
            loading={history.isPending}
            error={history.error}
            onRetry={() => void history.refetch()}
            actions={
              <Segmented label="History length" value={days} options={DAY_OPTIONS} onChange={setDays} />
            }
            footer="Hourly sales with stockout zones need an hourly endpoint, which this API version does not provide."
          >
            {history.data && !history.data.available ? (
              <UnavailableState title="History needs the ClickHouse warehouse">
                The backend runs in file mode (warehouse=false), so /history returns no rows.
              </UnavailableState>
            ) : history.data && history.data.rows.length === 0 ? (
              <EmptyState title="No history for this pair" />
            ) : (
              history.data && <HistoryChart rows={history.data.rows} height={300} />
            )}
          </ChartCard>

          <ChartCard
            className="xl:col-span-1"
            title="Tomorrow by hour"
            description="Expected demand profile, 06–21"
            ariaLabel={`Expected hourly demand for ${label.product(product)} tomorrow`}
            height={240}
            loading={pred.isPending}
            error={pred.error}
            onRetry={() => void pred.refetch()}
          >
            {item && item.profile.length > 0 ? (
              <ProfileChart profile={item.profile} height={240} />
            ) : (
              <EmptyState title="No profile" />
            )}
          </ChartCard>

          <ChartCard
            className="xl:col-span-2"
            title="What drives the forecast"
            description="Top 10 features by mean |SHAP| (log-odds). Global model-level importance, not per item."
            ariaLabel="Horizontal bar chart of the ten most important model features"
            height={300}
            loading={report.isPending}
            footer="Per-item SHAP values are not returned by the API."
          >
            {report.data && <ShapBars items={report.data.shap} height={300} />}
          </ChartCard>
        </div>
      )}
    </>
  );
}

function Stat({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd className={strong ? 'num mt-0.5 font-semibold text-text' : 'num mt-0.5'}>{v}</dd>
    </div>
  );
}
