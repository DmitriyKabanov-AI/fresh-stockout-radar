import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { useCitySummaries } from '@/api/queries';
import { Skeleton } from '@/components/Skeleton';
import { ErrorState } from '@/components/States';
import { cn } from '@/lib/cn';
import { fmt, label } from '@/lib/format';
import { listVariants, itemVariants } from '@/lib/motion';
import { RISK_CLASS, type RiskLevel } from '@/lib/risk';

/** Color a city relative to the network-wide alert share. */
function relativeLevel(share: number, overall: number): RiskLevel {
  const k = overall > 0 ? share / overall : 0;
  if (k < 0.85) return 'low';
  if (k < 1) return 'watch';
  if (k < 1.15) return 'high';
  return 'critical';
}

/**
 * Cities ranked by share of pairs at or above P*.
 * Built from /predictions counts (2 requests per city) because the API has no aggregate endpoint.
 */
export function CityRiskList({
  cities,
  pStar,
  runId,
  overall,
}: {
  cities: number[];
  pStar?: number;
  runId?: string;
  overall: number;
}) {
  const results = useCitySummaries(cities, pStar, runId);
  const loading = !pStar || results.some((r) => r.isPending);
  const failed = results.find((r) => r.error);
  if (failed)
    return (
      <ErrorState error={failed.error} onRetry={() => results.forEach((r) => r.error && void r.refetch())} />
    );
  if (loading)
    return (
      <div role="status" aria-busy="true" className="space-y-3">
        <span className="sr-only">Loading cities…</span>
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </div>
    );
  const rows = results.map((r) => r.data!).sort((a, b) => b.share - a.share);
  const max = Math.max(...rows.map((r) => r.share), 0.01);
  return (
    <motion.ol
      variants={listVariants}
      initial="initial"
      animate="animate"
      className="space-y-1"
      aria-label="Cities ranked by alert share"
    >
      {rows.map((r, i) => {
        const level = relativeLevel(r.share, overall);
        return (
          <motion.li key={r.city} variants={itemVariants}>
            <Link
              to={`/risks?city=${r.city}`}
              className="grid grid-cols-[20px_72px_1fr_auto] items-center gap-3 rounded-sm px-2 py-1.5 text-sm hover:bg-surface-2"
              aria-label={`${label.city(r.city)}: ${fmt.pct(r.share)} of items at risk, ${fmt.int(r.alerts)} alerts. Open risk list.`}
            >
              <span className="num text-xs text-muted">{i + 1}</span>
              <span className="font-medium">{label.city(r.city)}</span>
              <span className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                <span
                  className={cn('block h-full rounded-full', RISK_CLASS[level].bar)}
                  style={{ width: `${(r.share / max) * 100}%` }}
                />
              </span>
              <span className="num w-[108px] text-right text-xs">
                <span className={cn('font-semibold', RISK_CLASS[level].text)}>{fmt.pct(r.share)}</span>
                <span className="text-muted"> · {fmt.int(r.alerts)}</span>
              </span>
            </Link>
          </motion.li>
        );
      })}
    </motion.ol>
  );
}
