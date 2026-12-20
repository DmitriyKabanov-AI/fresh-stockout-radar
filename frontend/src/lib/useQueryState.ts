import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/** Фильтры живут в адресе: ссылку на выборку можно отправить коллеге. */
export function useQueryState() {
  const [params, setParams] = useSearchParams();
  const getNumber = (key: string): number | undefined => {
    const raw = params.get(key);
    if (raw === null || raw === '') return undefined;
    const value = Number(raw);
    return Number.isFinite(value) ? value : undefined;
  };
  const set = useCallback((patch: Record<string, string | number | boolean | undefined>) => {
    setParams((old) => {
      const next = new URLSearchParams(old);
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined || value === '' || value === false) next.delete(key);
        else next.set(key, value === true ? '1' : String(value));
      }
      return next;
    }, { replace: true });
  }, [setParams]);
  return { params, getNumber, set, reset: () => setParams({}, { replace: true }) };
}
