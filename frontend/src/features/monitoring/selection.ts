import type { ModelMetrics, ModelRow, Report } from '../../api/types';
import { value } from './modelMetrics';

export const families = ['Baseline', 'Линейные', 'Деревья', 'Бустинг', 'Другие'] as const;
export type Family = (typeof families)[number];

export function familyOf(row: ModelRow): Family {
  if (row.kind === 'baseline') return 'Baseline';
  switch (row.key) {
    case 'sgd':
    case 'logreg':
    case 'logistic_regression':
      return 'Линейные';
    case 'sklearn_rf':
    case 'extra_trees':
    case 'random_forest':
    case 'decision_tree':
    case 'rf':
      return 'Деревья';
    case 'catboost':
    case 'lightgbm':
    case 'xgboost':
    case 'gbt':
      return 'Бустинг';
    default:
      return 'Другие';
  }
}

// В таблице и на кнопках сравниваются точные тестовые метрики.
// Рабочая модель выбирается сервером на валидации независимо от этого списка.
// A single source for family buttons, learner buttons and comparison stars.
export function minimumCostModel(rows: ModelRow[]): ModelRow | undefined {
  let best: ModelRow | undefined;
  let min = Infinity;
  for (const row of rows) {
    const cost = value(row, 'cost_per_1000');
    if (cost !== null && cost < min) {
      best = row;
      min = cost;
    }
  }
  return best;
}

export function leaders(rows: ModelRow[]) {
  const valid = rows.filter(m => m.kind === 'model');
  const first = minimumCostModel(valid);
  if (!first) return new Set<string>();
  const min = value(first, 'cost_per_1000');
  return new Set(valid.filter(m => value(m, 'cost_per_1000') === min).map(m => m.key));
}

export type ModelChoice = { runId: string; key: string };

export function activeModel(report: Report, choice?: ModelChoice) {
  // A manual selection is respected within this run, not carried over to a new run.
  const selected = choice?.runId === report.run_id ? report.models.find(m => m.key === choice.key) : undefined;
  return selected
    ?? minimumCostModel(report.models.filter(m => m.kind === 'model'))
    ?? report.models.find(m => m.key === report.champion)
    ?? report.models[0];
}

export function distribution({ tp, fp, tn, fn }: ModelMetrics) {
  const positive = tp + fp;
  const negative = tn + fn;
  const total = positive + negative;
  if (!(total > 0)) return null;
  const perThousand = Math.round((positive * 1000) / total);
  return { positive, negative, total, perThousand };
}

export const splitNames = [
  ['train', 'Train', 'Обучение', 'var(--s1)'],
  ['calibration', 'Calibration', 'Калибровка', 'var(--violet)'],
  ['validation', 'Validation', 'Выбор модели', 'var(--s3)'],
  ['test', 'Test', 'Тест', 'var(--s2)'],
] as const;

export function splitParts(splits: Report['splits']) {
  const available = splitNames.flatMap(([key, name, label, color]) => {
    const split = splits[key];
    return split ? [{ ...split, key, name, label, color }] : [];
  });
  const total = available.reduce((sum, p) => sum + p.rows, 0);
  return available.map(p => ({ ...p, share: total ? p.rows / total : 0 }));
}
