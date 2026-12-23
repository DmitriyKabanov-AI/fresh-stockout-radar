import { createContext, useContext, useState } from 'react';
import type { Report, ScenarioQuery } from '../api/types';
import type { Supply } from '../features/analytics/supplyScenario';
import { clampHorizon, reportDates, scenarioDate } from '../lib/reportDates';
export { scenarioDate } from '../lib/reportDates';

interface ForecastSelection {
  initial: ScenarioQuery;
  draft: ScenarioQuery;
  query: ScenarioQuery;
  targetDate: string;
  cutoff: string;
  forecastStart: string;
  forecastEnd: string;
  maxDays: number;
  purchasePercent: number;
  setPurchasePercent: (value: number) => void;
  supplySettings: Record<string, Supply[]>;
  setSupplySettings: (scope: string, rows: Supply[]) => void;
  patch: (patch: Partial<ScenarioQuery>) => void;
  run: (query: ScenarioQuery) => void;
  reset: () => void;
}

export const ForecastContext = createContext<ForecastSelection | null>(null);

interface SavedSelection {
  key: string;
  draft: ScenarioQuery;
  query: ScenarioQuery;
}

/** Состояние живёт в Layout, а не в размонтируемых при переходе страницах. */
export function useForecastState(report: Report | undefined): ForecastSelection | null {
  const [purchase, setPurchase] = useState<{ key: string; percent: number } | null>(null);
  const [supplies, setSupplies] = useState<{ key: string; settings: Record<string, Supply[]> } | null>(null);
  const [saved, setSaved] = useState<SavedSelection | null>(null);
  const dates = report ? reportDates(report) : null;
  const key = report && dates ? [report.run_id, dates.cutoff, dates.forecastStart, dates.forecastEnd].join(':') : null;
  // При смене расчёта не переносим фильтры, горизонт или старый результат.
  if (saved && saved.key !== key) setSaved(null);
  if (purchase && purchase.key !== key) setPurchase(null);
  if (supplies && supplies.key !== key) setSupplies(null);
  if (!report || !dates || key === null) return null;
  const initial: ScenarioQuery = { days: Math.min(7, dates.maxDays), threshold: report.cost.threshold, group_by: 'product' };
  const defaults: SavedSelection = { key, draft: initial, query: initial };
  const { draft, query } = saved?.key === key ? saved : defaults;
  const patch = (p: Partial<ScenarioQuery>) => setSaved(old => {
    const current = old?.key === key ? old : defaults;
    return { ...current, draft: { ...current.draft, ...p, days: clampHorizon(p.days ?? current.draft.days, dates.maxDays) } };
  });
  const run = (q: ScenarioQuery) => {
    const next = { ...q, days: clampHorizon(q.days, dates.maxDays) };
    setSaved({ key, draft: next, query: next });
  };
  // Separate network/category scenarios survive navigation, but not a new
  // forecast run or the explicit global refresh.
  const setSupplySettings = (scope: string, rows: Supply[]) => setSupplies(old => ({
    key,
    settings: { ...(old?.key === key ? old.settings : {}), [scope]: rows },
  }));
  const reset = () => {
    setSaved(null);
    setPurchase(null);
    setSupplies(null);
  };
  return { ...dates, initial, draft, query, patch, run, reset,
    supplySettings: supplies?.key === key ? supplies.settings : {}, setSupplySettings, purchasePercent: purchase?.key === key ? purchase.percent : 0,
    setPurchasePercent: value => setPurchase({key, percent: Number.isFinite(value) ? Math.max(0,value) : 0}), targetDate: scenarioDate(dates.forecastStart, draft.days) };
}

export function useForecastSelection() {
  const state = useContext(ForecastContext);
  if (!state) throw new Error('ForecastContext пуст');
  return state;
}
