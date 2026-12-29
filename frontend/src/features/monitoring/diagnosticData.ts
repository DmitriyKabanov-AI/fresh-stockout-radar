import type { HoldoutDay, ModelRow, Report } from '../../api/types';
import { comparisonRows, value } from './modelMetrics';

export type ThresholdRow = Report['threshold_sweep'][number];
export const ratio = (a: number, b: number) => b > 0 && Number.isFinite(a) && Number.isFinite(b) ? a / b : null;
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function classificationRates({ tp, fp, tn, fn }: ThresholdRow | HoldoutDay) {
  const den = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  return {
    accuracy: ratio(tp + tn, tp + fp + tn + fn),
    recall: ratio(tp, tp + fn),
    specificity: ratio(tn, tn + fp),
    precision: ratio(tp, tp + fp),
    f1: ratio(2 * tp, 2 * tp + fp + fn),
    mcc: den > 0 ? (tp * tn - fp * fn) / den : 0,
  };
}

// The report stores group size, mean probability and actual positive share,
// not individual scores. Class counts come from those groups, not ROC geometry.
function probabilityGroups(model: ModelRow) {
  return (model.curves?.calibration ?? []).flatMap(({ prob, actual, n }) => {
    if (!finite(prob) || prob < 0 || prob > 1 || !finite(actual) || actual < 0 || actual > 1
      || !Number.isInteger(n) || n <= 0) return [];
    const pos = Math.round(n * actual);
    return [{ prob, pos, neg: n - pos }];
  });
}

export function probabilityDistribution(model: ModelRow) {
  const groups = probabilityGroups(model);
  const pos = groups.reduce((s, g) => s + g.pos, 0);
  const neg = groups.reduce((s, g) => s + g.neg, 0);
  if (!groups.length) return [];
  const bins = Array.from({ length: 10 }, (_, i) => ({
    label: `${i * 10}–${(i + 1) * 10}%`, pos: 0, neg: 0,
  }));
  for (const g of groups) {
    const bin = bins[Math.min(9, Math.floor(g.prob * 10))];
    bin.pos += g.pos;
    bin.neg += g.neg;
  }
  return bins.map(b => ({ ...b, positive: ratio(b.pos, pos), negative: ratio(b.neg, neg) }));
}

export function thresholdData(report: Report, model: ModelRow) {
  // Only the working classifier has a saved sweep of actual decision thresholds.
  const actual = model.key === report.champion ? (report.threshold_sweep ?? [])
    .filter(r => finite(r.threshold) && r.threshold >= 0 && r.threshold <= 1
      && [r.tp, r.fp, r.tn, r.fn].every(n => Number.isInteger(n) && n >= 0)
      && r.tp + r.fn === model.metrics.tp + model.metrics.fn
      && r.tn + r.fp === model.metrics.tn + model.metrics.fp)
    .sort((a, b) => a.threshold - b.threshold) : [];
  if (actual.length > 1) return { rows: actual, approximate: false };

  // For other models approximate the threshold sweep using each group's
  // representative probability. A group's unknown internal variation is not reconstructed.
  const groups = probabilityGroups(model);
  if (!groups.length) return { rows: [], approximate: true };
  const pos = groups.reduce((s, g) => s + g.pos, 0);
  const neg = groups.reduce((s, g) => s + g.neg, 0);
  const rows = Array.from({ length: 101 }, (_, i) => {
    const threshold = i / 100;
    const tp = groups.reduce((s, g) => s + (g.prob >= threshold ? g.pos : 0), 0);
    const fp = groups.reduce((s, g) => s + (g.prob >= threshold ? g.neg : 0), 0);
    return { threshold, tp, fp, fn: pos - tp, tn: neg - fp };
  });
  return { rows, approximate: true };
}

export function ksPoints(rows: ThresholdRow[]) {
  return rows.map(r => {
    // CDF at t is the fraction with score strictly below t (alert rule p >= t).
    const positive = ratio(r.fn, r.tp + r.fn);
    const negative = ratio(r.tn, r.fp + r.tn);
    return { threshold: r.threshold, positive, negative, ks: positive === null || negative === null
      ? null : Math.abs(negative - positive) };
  });
}

export function forecastDays(report: Report, model: ModelRow) {
  // Keep the entire horizon; unknown fact is null, never a zero observation.
  const rows = report.holdout?.daily_by_model?.[model.key] ?? [];
  return Array.from({ length: report.holdout?.days ?? 30 }, (_, i) => {
    const horizon = i + 1;
    const r = rows.find(row => row.horizon === horizon);
    const valid = r && r.n > 0 && [r.tp, r.fp, r.tn, r.fn].every(n => Number.isInteger(n) && n >= 0)
      && r.tp + r.fp + r.tn + r.fn === r.n;
    return {
      horizon,
      date: r?.date ?? null,
      n: r?.n ?? 0,
      rates: valid ? classificationRates(r) : null,
      // Compare only the forecasts for the same pairs as the observed facts.
      actual: r && r.n > 0 && finite(r.actual) ? ratio(r.actual, r.n) : null,
      predicted: r && r.n > 0 && finite(r.matched_expected) ? ratio(r.matched_expected, r.n) : null,
    };
  });
}

export function onsetErrors(report: Report) {
  const rows = comparisonRows(report).flatMap(model => {
    const mae = value(model, 'onset_mae');
    return mae === null || mae < 0 ? [] : [{ key: model.key, name: model.name, mae }];
  });
  const base = report.onset?.baseline;
  if (base && base.n > 0 && finite(base.mae) && base.mae >= 0) {
    rows.push({ key: '__onset_reference__', name: base.label ? 'Всегда ' + base.label : 'Простое правило', mae: base.mae });
  }
  return rows.sort((a, b) => a.mae - b.mae);
}
