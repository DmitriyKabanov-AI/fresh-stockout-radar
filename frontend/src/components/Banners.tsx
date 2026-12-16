import { useQueryClient } from '@tanstack/react-query';
import { useHealth } from '@/api/queries';
import { ApiError } from '@/api/client';
import { USE_MOCKS } from '@/lib/env';

export function DemoBadge() {
  if (!USE_MOCKS) return null;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-risk-mid/40 bg-risk-mid/10 px-2 py-0.5 text-xs font-semibold text-risk-mid"
      title="Mock Service Worker is answering API calls with generated data"
    >
      Demo data
    </span>
  );
}

/** Global "API unreachable" bar driven by /health polling. */
export function OfflineBanner() {
  const health = useHealth();
  const qc = useQueryClient();
  const offline = health.error instanceof ApiError && health.error.offline;
  const noReport = health.data && health.data.report_available === false;
  if (!offline && !noReport) return null;
  return (
    <div role="alert" className="border-b border-risk-critical/30 bg-risk-critical/10">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm text-risk-critical">
        <span className="font-medium">
          {offline
            ? 'API unreachable. Showing cached data where possible.'
            : 'Backend is up, but no forecast is published yet.'}
        </span>
        <button
          type="button"
          className="btn h-8 border-risk-critical/40"
          onClick={() => {
            void health.refetch();
            void qc.invalidateQueries();
          }}
        >
          Retry
        </button>
      </div>
    </div>
  );
}
