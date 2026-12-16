import { keepPreviousData, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ApiError, apiGet } from './client';
import { historySchema, healthSchema, predictionsSchema, reportSchema, type SortKey } from './schemas';
import { toRiskItem } from './adapters';

export const qk = {
  health: ['health'] as const,
  report: ['report'] as const,
  predictions: (p: PredictionParams) => ['predictions', p] as const,
  history: (p: { store: number; product: number; days: number; runId?: string }) => ['history', p] as const,
};

export function useHealth() {
  return useQuery({
    queryKey: qk.health,
    queryFn: ({ signal }) => apiGet('/health', healthSchema, undefined, { signal, timeoutMs: 5000 }),
    refetchInterval: 30_000,
    retry: false,
  });
}

export function useReport() {
  return useQuery({
    queryKey: qk.report,
    queryFn: ({ signal }) => apiGet('/report', reportSchema, undefined, { signal }),
    staleTime: 5 * 60_000,
  });
}

export interface PredictionParams {
  city?: number;
  category?: number;
  store?: number;
  product?: number;
  min_risk?: number;
  sort?: SortKey;
  limit?: number;
  offset?: number;
}

/** When the backend answers 409 (run changed), refresh the report; all keyed queries follow. */
function useStaleRunGuard(error: unknown) {
  const qc = useQueryClient();
  useEffect(() => {
    if (error instanceof ApiError && error.staleRun) void qc.invalidateQueries({ queryKey: qk.report });
  }, [error, qc]);
}

async function fetchPredictions(p: PredictionParams, runId: string | undefined, signal: AbortSignal) {
  const res = await apiGet('/predictions', predictionsSchema, { ...p, run_id: runId }, { signal });
  return { total: res.total, runId: res.run_id, source: res.source, items: res.rows.map(toRiskItem) };
}

export function usePredictions(p: PredictionParams, enabled = true) {
  const report = useReport();
  const runId = report.data?.run_id;
  const q = useQuery({
    queryKey: [...qk.predictions(p), runId],
    queryFn: ({ signal }) => fetchPredictions(p, runId, signal),
    enabled: enabled && !!runId,
    placeholderData: keepPreviousData,
  });
  useStaleRunGuard(q.error);
  return q;
}

/**
 * Per-city summary built from the existing API only: two count queries per city
 * (all pairs with top item, and alerts ≥ P*). No aggregation endpoint exists.
 */
export function useCitySummaries(cities: number[], pStar: number | undefined, runId: string | undefined) {
  return useQueries({
    queries: cities.map((city) => ({
      queryKey: ['city-summary', city, pStar, runId],
      enabled: pStar !== undefined && !!runId,
      staleTime: 5 * 60_000,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const [all, alerts] = await Promise.all([
          fetchPredictions({ city, sort: 'probability', limit: 1 }, runId, signal),
          fetchPredictions({ city, min_risk: pStar, sort: 'lost_demand', limit: 1 }, runId, signal),
        ]);
        return {
          city,
          pairs: all.total,
          alerts: alerts.total,
          share: all.total ? alerts.total / all.total : 0,
          top: all.items[0] ?? null,
        };
      },
    })),
  });
}

export function useHistory(store: number, product: number, days: number) {
  const report = useReport();
  const runId = report.data?.run_id;
  const q = useQuery({
    queryKey: qk.history({ store, product, days, runId }),
    queryFn: ({ signal }) =>
      apiGet('/history', historySchema, { store, product, days, run_id: runId }, { signal }),
    enabled: !!runId && Number.isFinite(store) && Number.isFinite(product),
    placeholderData: keepPreviousData,
  });
  useStaleRunGuard(q.error);
  return q;
}
