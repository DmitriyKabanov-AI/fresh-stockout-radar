import { delay, http, HttpResponse } from 'msw';
import { API_URL } from '@/lib/env';
import { SORT_KEYS, type PredictionRow, type SortKey } from '@/api/schemas';
import { buildReport, historyRows, predictionRows, RUN_ID } from './fixtures/data';

const u = (p: string) => `${API_URL}${p}`;
const LATENCY = import.meta.env.MODE === 'test' ? 0 : 220;

const intParam = (v: string | null) => (v === null || v === '' ? null : Number.parseInt(v, 10));

export const handlers = [
  http.get(u('/health'), async () => {
    await delay(LATENCY / 2);
    return HttpResponse.json({ status: 'ok', report_available: true });
  }),

  http.get(u('/report'), async () => {
    await delay(LATENCY);
    return HttpResponse.json(buildReport());
  }),

  // Mirrors scripts/api.py::predictions (file mode): filter, sort DESC, paginate, 409 on run mismatch.
  http.get(u('/predictions'), async ({ request }) => {
    await delay(LATENCY);
    const q = new URL(request.url).searchParams;
    const runId = q.get('run_id');
    if (runId && runId !== RUN_ID)
      return HttpResponse.json({ detail: 'Report changed; refresh dashboard' }, { status: 409 });
    const sort = (q.get('sort') ?? 'lost_demand') as SortKey;
    if (!SORT_KEYS.includes(sort)) return HttpResponse.json({ detail: 'Invalid sort' }, { status: 422 });
    const limit = intParam(q.get('limit')) ?? 30;
    const offset = intParam(q.get('offset')) ?? 0;
    if (limit < 1 || limit > 200 || offset < 0)
      return HttpResponse.json({ detail: 'Invalid paging' }, { status: 422 });
    const minRisk = Number(q.get('min_risk') ?? 0);
    const filters: [keyof PredictionRow, number | null][] = [
      ['city_id', intParam(q.get('city'))],
      ['first_category_id', intParam(q.get('category'))],
      ['store_id', intParam(q.get('store'))],
      ['product_id', intParam(q.get('product'))],
    ];
    const rows = predictionRows()
      .filter((x) => x.probability >= minRisk && filters.every(([k, v]) => v === null || x[k] === v))
      .sort(
        (a, b) =>
          (b[sort] as number) - (a[sort] as number) || a.store_id - b.store_id || a.product_id - b.product_id,
      );
    return HttpResponse.json({
      total: rows.length,
      rows: rows.slice(offset, offset + limit),
      run_id: RUN_ID,
      source: 'demo',
    });
  }),

  http.get(u('/history'), async ({ request }) => {
    await delay(LATENCY);
    const q = new URL(request.url).searchParams;
    const store = intParam(q.get('store'));
    const product = intParam(q.get('product'));
    const days = intParam(q.get('days')) ?? 14;
    if (store === null || product === null)
      return HttpResponse.json({ detail: 'store and product required' }, { status: 422 });
    const runId = q.get('run_id');
    if (runId && runId !== RUN_ID) return HttpResponse.json({ detail: 'Report changed' }, { status: 409 });
    return HttpResponse.json({
      rows: historyRows(store, product, Math.min(Math.max(days, 1), 90)),
      available: true,
    });
  }),
];
