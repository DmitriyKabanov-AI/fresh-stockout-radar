import { createContext, useContext } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AnalyticsParams, AnalyticsSnapshot, AvailabilityMonth, Eda, GroupDetail, GroupRow, Pair, PredictionPage, PredictionQuery, Report, Status, ScenarioQuery, ScenarioResult } from './types';

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function search(params: object): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== false && value !== '') q.set(key, String(value));
  }
  // Сервер по умолчанию сортирует по убыванию, поэтому false передаём явно.
  if ('descending' in params && params.descending === false) q.set('descending', 'false');
  const text = q.toString();
  return text ? `?${text}` : '';
}

async function get<T>(path: string, params: object = {}): Promise<T> {
  if (__MOCK__) {
    const { handle } = await import('../mocks/handlers');
    return handle(path, params) as T;
  }
  let response: Response;
  try {
    response = await fetch(`/api${path}${search(params)}`);
  } catch {
    throw new ApiError(0, 'Сервер не отвечает. Проверьте сеть и контейнер api.');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = typeof body?.detail === 'string' ? body.detail : `Ошибка сервера ${response.status}`;
    throw new ApiError(response.status, detail);
  }
  return response.json();
}

// Only the Analytics subtree supplies this context; Forecast keeps its existing API contract.
export const AnalyticsQueryContext = createContext<AnalyticsParams>({});
export const useAnalyticsParams = () => useContext(AnalyticsQueryContext);
// Display-only adjustment: the API cache, model probabilities and facts remain original.
export const AnalyticsLossFactorContext = createContext(1);
export const useAnalyticsLossFactor = () => useContext(AnalyticsLossFactorContext);
export const useAnalytics = (runId: string, scope: AnalyticsParams) =>
  useQuery({
    queryKey: ['analytics', runId, scope],
    queryFn: async () => {
      const result = await get<AnalyticsSnapshot>('/analytics', scope);
      if (result.run_id !== runId) throw new ApiError(409, 'Расчёт обновился. Обновите данные.');
      return result;
    },
    enabled: !!runId,
    placeholderData: keepPreviousData,
  });

/** Независимый от ползунка горизонта ряд на весь сохранённый период. */
export const useAvailabilityMonth = (runId: string) =>
  useQuery({
    queryKey: ['availability-month', runId],
    queryFn: async () => {
      const result = await get<AvailabilityMonth>('/analytics/availability-month');
      if (result.run_id !== runId) throw new ApiError(409, 'Расчёт обновился. Обновите данные.');
      return result;
    },
    enabled: !!runId,
    staleTime: Infinity,
  });

export const exportUrl = (q: PredictionQuery) => `/api/predictions.csv${search(q)}`;

export const useReport = () =>
  useQuery({ queryKey: ['report'], queryFn: () => get<Report>('/report'), refetchInterval: 120_000 });

/** Данные страниц привязаны к расчёту: новый run_id сбрасывает их кеш. */
export const useEda = (runId?: string) =>
  useQuery({ queryKey: ['eda', runId], queryFn: () => get<Eda>('/eda'), enabled: !!runId });

export const usePredictions = (runId: string | undefined, q: PredictionQuery) => {
  const params = { ...q, ...useAnalyticsParams() };
  const factor = useAnalyticsLossFactor();
  return useQuery({
    queryKey: ['predictions', runId, params],
    queryFn: () => get<PredictionPage>('/predictions', params),
    select: data => factor===1 ? data : {...data,lost_demand:data.lost_demand*factor,rows:data.rows.map(r=>({...r,lost_demand:r.lost_demand*factor}))},
    enabled: !!runId,
    placeholderData: keepPreviousData,
  });
};

export const usePair = (runId: string | undefined, store?: number, product?: number) => {
  const scope = useAnalyticsParams();
  return useQuery({
    queryKey: ['pair', runId, store, product, scope],
    queryFn: () => get<Pair>(`/pairs/${store}/${product}`, scope),
    enabled: !!runId && store !== undefined && product !== undefined,
  });
};

export const useGroupDetail = (runId: string, kind: 'stores' | 'products', id?: number, filter?: number) => {
  const scope = useAnalyticsParams();
  const params = {...scope, ...(kind === 'stores' ? {city: filter} : {category: filter})};
  return useQuery({
    queryKey: ['group-detail', runId, kind, id, params],
    queryFn: async () => {
      const result = await get<GroupDetail>(`/groups/${kind}/${id}`, params);
      if (result.run_id !== runId) throw new ApiError(409, 'Расчёт обновился. Обновите данные.');
      return result;
    },
    enabled: !!runId && id !== undefined,
  });
};

export const useStores = (runId?: string, city?: number) => {
  const scope = useAnalyticsParams();
  const factor = useAnalyticsLossFactor();
  return useQuery({
    queryKey: ['stores', runId, city, scope],
    queryFn: () => get<GroupRow[]>('/stores', { city, ...scope }),
    select: data => factor===1 ? data : data.map(r=>({...r,lost_demand:r.lost_demand*factor})),
    enabled: !!runId,
    placeholderData: keepPreviousData,
  });
};

export const useProducts = (runId?: string, category?: number) => {
  const scope = useAnalyticsParams();
  const factor = useAnalyticsLossFactor();
  return useQuery({
    queryKey: ['products', runId, category, scope],
    queryFn: () => get<GroupRow[]>('/products', { category, ...scope }),
    select: data => factor===1 ? data : data.map(r=>({...r,lost_demand:r.lost_demand*factor})),
    enabled: !!runId,
    placeholderData: keepPreviousData,
  });
};

export const useStatus = (enabled: boolean) =>
  useQuery({ queryKey: ['status'], queryFn: () => get<Status>('/status'), enabled, refetchInterval: 5000 });

export interface Links { spark: string; airflow: string; jupyter: string; clickhouse: string; api: string }
export const useLinks = () =>
  useQuery({
    queryKey: ['links'],
    queryFn: async () => (await fetch('/config.json')).json() as Promise<Links>,
    staleTime: Infinity,
    retry: false,
  });

export const useScenario = (runId: string, q: ScenarioQuery) =>
  useQuery({
    queryKey: ['scenario', runId, q],
    queryFn: async () => {
      const result = await get<ScenarioResult>('/scenario', q);
      if (result.run_id !== runId) throw new ApiError(409, 'Расчёт обновился. Обновите данные.');
      return result;
    },
    enabled: !!runId,
  });
