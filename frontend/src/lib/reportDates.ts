import type { Report } from '../api/types';

const DAY_MS = 864e5;
const MAX_HORIZON = 30;
const midnight = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z');

/** Горизонт 1 соответствует первому дню после снимка признаков. */
export function scenarioDate(firstDay: string, days: number) {
  return new Date(midnight(firstDay) + (days - 1) * DAY_MS).toISOString().slice(0, 10);
}

/** Даты расчёта из отчёта, а не из общего диапазона исходного датасета.
 * Train заканчивается раньше: последующие данные используются для Calibration,
 * включая выбор рабочей модели. Граница всего процесса — origin (asof).
 */
export function reportDates(report: Pick<Report, 'asof' | 'target_date' | 'holdout' | 'splits'>) {
  const cutoff = report.holdout?.origin ?? report.asof;
  const first = report.holdout?.first ?? report.target_date;
  const last = report.holdout?.last ?? scenarioDate(first, MAX_HORIZON);
  const daysAvailable = Math.floor((midnight(last) - midnight(first)) / DAY_MS) + 1;
  const maxDays = Math.min(MAX_HORIZON, Math.max(1, daysAvailable));
  return {
    trainingStart: report.splits.train.start,
    cutoff,
    forecastStart: first,
    forecastEnd: scenarioDate(first, maxDays),
    maxDays,
  };
}

export function clampHorizon(days: number, maxDays: number) {
  return Math.min(maxDays, Math.max(1, Number.isFinite(days) ? Math.trunc(days) : 1));
}
