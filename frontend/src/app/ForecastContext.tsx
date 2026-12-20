import { createContext, useContext, useState } from 'react';
import type { Report, ScenarioQuery } from '../api/types';

interface ForecastSelection {
  initial: ScenarioQuery;
  draft: ScenarioQuery;
  query: ScenarioQuery;
  targetDate: string;
  patch: (patch: Partial<ScenarioQuery>) => void;
  run: (query: ScenarioQuery) => void;
}

export const ForecastContext = createContext<ForecastSelection | null>(null);

/** Первый день горизонта — дата сохранённого прогноза, не конец Train. */
export function scenarioDate(firstDay: string, days: number) {
  const date = new Date(firstDay + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days - 1);
  return date.toISOString().slice(0, 10);
}

interface SavedSelection {
  key: string;
  draft: ScenarioQuery;
  query: ScenarioQuery;
}

/** Состояние живёт в Layout, а не в размонтируемых при переходе страницах. */
export function useForecastState(report: Report | undefined): ForecastSelection | null {
  const [saved, setSaved] = useState<SavedSelection | null>(null);
  const key = report ? report.run_id + ':' + report.target_date : null;
  // При смене расчёта не переносим фильтры, горизонт или старый результат.
  if (saved && saved.key !== key) setSaved(null);
  if (!report || key === null) return null;
  const initial: ScenarioQuery = { days: 7, threshold: report.cost.threshold, group_by: 'product' };
  const defaults: SavedSelection = { key, draft: initial, query: initial };
  const { draft, query } = saved?.key === key ? saved : defaults;
  const patch = (p: Partial<ScenarioQuery>) => setSaved(old => {
    const current = old?.key === key ? old : defaults;
    return { ...current, draft: { ...current.draft, ...p } };
  });
  const run = (q: ScenarioQuery) => setSaved({ key, draft: q, query: q });
  return { initial, draft, query, patch, run, targetDate: scenarioDate(report.target_date, draft.days) };
}

export function useForecastSelection() {
  const state = useContext(ForecastContext);
  if (!state) throw new Error('ForecastContext пуст');
  return state;
}
