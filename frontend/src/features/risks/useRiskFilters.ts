import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SORT_KEYS, type SortKey } from '@/api/schemas';

export interface RiskFilters {
  city: string;
  store: string;
  category: string;
  /** null → use P* from the report */
  minProb: number | null;
  sort: SortKey;
  limit: number;
  offset: number;
}

const LIMITS = [25, 50, 100, 200];

/** Filters live in the URL so a filtered view can be shared or bookmarked. */
export function useRiskFilters() {
  const [sp, setSp] = useSearchParams();
  const filters: RiskFilters = useMemo(() => {
    const sort = sp.get('sort') as SortKey;
    const limit = Number(sp.get('limit'));
    const mp = sp.get('min');
    return {
      city: sp.get('city') ?? '',
      store: sp.get('store') ?? '',
      category: sp.get('category') ?? '',
      minProb:
        mp !== null && mp !== '' && Number.isFinite(Number(mp)) ? Math.min(1, Math.max(0, Number(mp))) : null,
      sort: SORT_KEYS.includes(sort) ? sort : 'probability',
      limit: LIMITS.includes(limit) ? limit : 25,
      offset: Math.max(0, Number(sp.get('offset')) || 0),
    };
  }, [sp]);

  const update = useCallback(
    (patch: Partial<Record<keyof RiskFilters, string | number | null>>, resetPage = true) => {
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          const map: Record<string, string> = { minProb: 'min' };
          for (const [k, v] of Object.entries(patch)) {
            const key = map[k] ?? k;
            if (v === null || v === '' || v === undefined) next.delete(key);
            else next.set(key, String(v));
          }
          if (resetPage && !('offset' in patch)) next.delete('offset');
          return next;
        },
        { replace: true },
      );
    },
    [setSp],
  );

  const reset = useCallback(() => setSp(new URLSearchParams(), { replace: true }), [setSp]);
  return { filters, update, reset, limits: LIMITS };
}
