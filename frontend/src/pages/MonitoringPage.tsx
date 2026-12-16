import { motion } from 'framer-motion';
import { METRIC_LABELS, modelVersion } from '@/api/adapters';
import { useReport } from '@/api/queries';
import { ChartCard } from '@/components/ChartCard';
import { PageHeader } from '@/components/PageHeader';
import { Skeleton } from '@/components/Skeleton';
import { ErrorState } from '@/components/States';
import {
  CalibrationChart,
  DRIFT_FEATURES,
  DriftChart,
  PrCurve,
  TrendChart,
} from '@/features/monitoring/charts';
import { RunStatusCard } from '@/features/monitoring/RunStatusCard';
import { featureLabel } from '@/features/products/ShapBars';
import { cn } from '@/lib/cn';
import { fmt } from '@/lib/format';
import { itemVariants, listVariants } from '@/lib/motion';
import { psiStatus, RISK_CLASS } from '@/lib/risk';

const SHOWN = [
  'average_precision',
  'roc_auc',
  'brier_score',
  'ece',
  'precision',
  'recall',
  'f2',
  'cost_per_1000',
];

export function MonitoringPage() {
  const report = useReport();
  const r = report.data;

  if (report.error && !r)
    return (
      <>
        <PageHeader title="Monitoring" />
        <div className="card">
          <ErrorState error={report.error} onRetry={() => void report.refetch()} />
        </div>
      </>
    );

  const m = r?.classification.metrics ?? {};
  const b = r?.baseline?.metrics ?? {};
  const lastDrift = r?.drift[r.drift.length - 1];

  return (
    <>
      <PageHeader
        title="Monitoring"
        subtitle={
          r ? (
            <>
              Model <span className="font-medium text-text">{modelVersion(r)}</span> · time-based holdout ·{' '}
              {fmt.int(m.n_scored)} pairs scored
            </>
          ) : (
            'Model quality, drift and pipeline runs'
          )
        }
      />

      <motion.ul
        variants={listVariants}
        initial="initial"
        animate="animate"
        className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4"
        aria-label="Holdout metrics"
      >
        {SHOWN.map((key) => {
          const meta = METRIC_LABELS[key];
          const v = m[key];
          const base = b[key];
          const better = v != null && base != null ? (meta.better === 'high' ? v >= base : v <= base) : null;
          return (
            <motion.li key={key} variants={itemVariants} className="card min-h-[96px] p-3" title={meta.hint}>
              <p className="text-xs font-medium text-muted">{meta.label}</p>
              {r ? (
                <>
                  <p className="num mt-1 text-[22px] font-semibold leading-7">
                    {key === 'cost_per_1000' ? fmt.int(v) : fmt.dec3(v)}
                  </p>
                  {base != null && (
                    <p className={cn('num text-xs', better ? 'text-risk-low' : 'text-risk-critical')}>
                      baseline {key === 'cost_per_1000' ? fmt.int(base) : fmt.dec3(base)}
                    </p>
                  )}
                </>
              ) : (
                <Skeleton className="mt-2 h-7 w-20" />
              )}
            </motion.li>
          );
        })}
      </motion.ul>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {r ? <RunStatusCard report={r} /> : <Skeleton className="h-[300px]" />}

        <section className="card p-4" aria-labelledby="drift-now">
          <h2 id="drift-now" className="text-[15px]">
            Feature drift today
          </h2>
          <p className="mb-3 text-xs text-muted">
            PSI of the scoring day vs training sample. Below 0.1 stable, above 0.25 drift.
          </p>
          {!lastDrift ? (
            <Skeleton className="h-[200px]" />
          ) : (
            <table className="w-full text-sm">
              <caption className="sr-only">
                Population stability index per monitored feature on {lastDrift.date}
              </caption>
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th scope="col" className="py-2 font-medium">
                    Feature
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    PSI
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {DRIFT_FEATURES.map((f) => {
                  const v = lastDrift[f] as number | null | undefined;
                  const s = psiStatus(v);
                  return (
                    <tr key={f} className="h-10 border-b border-border/70">
                      <td>{featureLabel(f)}</td>
                      <td className="num text-right">{fmt.dec3(v)}</td>
                      <td className="text-right">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xs font-medium',
                            RISK_CLASS[s.level].text,
                            RISK_CLASS[s.level].bg,
                          )}
                        >
                          {s.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <ChartCard
          title="Actual vs predicted stockout rate"
          description="Daily, test period"
          ariaLabel="Line chart comparing actual and predicted daily stockout rate"
          height={280}
          loading={!r}
        >
          {r && <TrendChart trend={r.trend} height={280} />}
        </ChartCard>

        <ChartCard
          title="Feature drift (PSI)"
          description="Per day, test period and scoring day"
          ariaLabel="Line chart of population stability index per feature by day"
          height={280}
          loading={!r}
        >
          {r && <DriftChart drift={r.drift} height={280} />}
        </ChartCard>

        <ChartCard
          title="Calibration"
          description="Predicted probability vs observed rate, 10 bins"
          ariaLabel="Reliability diagram"
          height={280}
          loading={!r}
          footer={
            r ? (
              <>
                Brier {fmt.dec3(m.brier_score)} · ECE {fmt.dec3(m.ece)}
              </>
            ) : undefined
          }
        >
          {r && <CalibrationChart bins={r.classification.calibration} height={280} />}
        </ChartCard>

        <ChartCard
          title="Precision–recall"
          description="Holdout, calibrated model"
          ariaLabel="Precision recall curve"
          height={280}
          loading={!r}
          footer={
            r ? (
              <>
                PR-AUC {fmt.dec3(m.average_precision)} · prevalence {fmt.pct1(r.classification.prevalence)}
              </>
            ) : undefined
          }
        >
          {r && <PrCurve pr={r.classification.pr} height={280} />}
        </ChartCard>
      </div>
      <p className="mt-4 text-xs text-muted">
        PR-AUC and Brier are computed once per run on the holdout. Day-by-day PR-AUC is not part of
        report.json.
      </p>
    </>
  );
}
