import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/** Фильтры и активный раздел аналитики живут в адресе. */
export function useQueryState() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const getNumber = (key: string): number | undefined => {
    const raw = params.get(key);
    if (raw === null || raw === '') return undefined;
    const value = Number(raw);
    return Number.isFinite(value) ? value : undefined;
  };
  const set = useCallback((patch: Record<string, string | number | boolean | undefined>) => {
    const next = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === '' || value === false) next.delete(key);
      else next.set(key, value === true ? '1' : String(value));
    }
    void navigate({ pathname: location.pathname, search: next.toString(), hash: location.hash }, { replace: true });
  }, [location.pathname, location.search, location.hash, navigate]);
  return { params, getNumber, set, reset: () => void navigate({ pathname: location.pathname, search: '', hash: location.hash }, { replace: true }) };
}
