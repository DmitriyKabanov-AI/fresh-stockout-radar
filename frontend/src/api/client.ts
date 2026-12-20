import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { Eda, GroupRow, Pair, PredictionPage, PredictionQuery, Report, Status, ScenarioQuery, ScenarioResult } from './types';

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

export const exportUrl = (q: PredictionQuery) => `/api/predictions.csv${search(q)}`;

export const useReport = () =>
  useQuery({ queryKey: ['report'], queryFn: () => get<Report>('/report'), refetchInterval: 120_000 });

/** Данные страниц привязаны к расчёту: новый run_id сбрасывает их кеш. */
export const useEda = (runId?: string) =>
  useQuery({ queryKey: ['eda', runId], queryFn: () => get<Eda>('/eda'), enabled: !!runId });

export const usePredictions = (runId: string | undefined, q: PredictionQuery) =>
  useQuery({
    queryKey: ['predictions', runId, q],
    queryFn: () => get<PredictionPage>('/predictions', q),
    enabled: !!runId,
    placeholderData: keepPreviousData,
  });

export const usePair = (runId: string | undefined, store?: number, product?: number) =>
  useQuery({
    queryKey: ['pair', runId, store, product],
    queryFn: () => get<Pair>(`/pairs/${store}/${product}`),
    enabled: !!runId && store !== undefined && product !== undefined,
  });

export const useStores = (runId?: string, city?: number) =>
  useQuery({
    queryKey: ['stores', runId, city],
    queryFn: () => get<GroupRow[]>('/stores', { city }),
    enabled: !!runId,
    placeholderData: keepPreviousData,
  });

export const useProducts = (runId?: string, category?: number) =>
  useQuery({
    queryKey: ['products', runId, category],
    queryFn: () => get<GroupRow[]>('/products', { category }),
    enabled: !!runId,
    placeholderData: keepPreviousData,
  });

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
