import type { ZodType } from 'zod';
import { API_URL } from '@/lib/env';

export type ApiErrorKind = 'network' | 'timeout' | 'http' | 'parse';

export class ApiError extends Error {
  constructor(
    public kind: ApiErrorKind,
    message: string,
    public status?: number,
    public detail?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  /** 503 from api.py: report.json is missing → pipeline has not been run. */
  get noReport() {
    return this.status === 503;
  }
  /** 409 from api.py: run_id changed between requests. */
  get staleRun() {
    return this.status === 409;
  }
  get offline() {
    return this.kind === 'network' || this.kind === 'timeout';
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export function buildUrl(path: string, query?: Query): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    qs.set(k, String(v));
  }
  const s = qs.toString();
  return `${API_URL}${path}${s ? `?${s}` : ''}`;
}

export async function apiGet<T>(
  path: string,
  schema: ZodType<T, any, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  query?: Query,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort('timeout'), opts.timeoutMs ?? 15000);
  const onAbort = () => ctrl.abort(opts.signal?.reason);
  opts.signal?.addEventListener('abort', onAbort);
  let res: Response;
  try {
    res = await fetch(buildUrl(path, query), {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
  } catch (e) {
    if (ctrl.signal.reason === 'timeout') throw new ApiError('timeout', 'The API did not respond in time.');
    if (opts.signal?.aborted) throw e;
    throw new ApiError('network', 'Cannot reach the API.');
  } finally {
    clearTimeout(timeout);
    opts.signal?.removeEventListener('abort', onAbort);
  }

  let body: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      if (res.ok) throw new ApiError('parse', 'The API returned invalid JSON.', res.status);
    }
  }
  if (!res.ok) {
    const detail = (body as { detail?: unknown } | null)?.detail;
    throw new ApiError(
      'http',
      typeof detail === 'string' ? detail : `Request failed (${res.status}).`,
      res.status,
      body,
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    if (import.meta.env.DEV) console.error('Schema mismatch', path, parsed.error.issues);
    throw new ApiError('parse', 'The API response has an unexpected shape.', res.status, parsed.error.issues);
  }
  return parsed.data;
}
