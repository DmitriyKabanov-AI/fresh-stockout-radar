import type { ModelMetrics, ModelRow, Report } from '../../api/types';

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
export function leaders(rows: ModelRow[]) {
  const valid = rows.filter((m) => m.kind === 'model' && Number.isFinite(m.metrics.cost_per_1000));
  const min = Math.min(...valid.map((m) => m.metrics.cost_per_1000));
  return new Set(valid.filter((m) => m.metrics.cost_per_1000 === min).map((m) => m.key));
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
