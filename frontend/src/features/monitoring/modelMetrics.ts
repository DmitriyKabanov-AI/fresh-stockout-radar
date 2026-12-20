import type { ModelMetrics, ModelRow } from '../../api/types';
import { bytes, duration, number } from '../../lib/format';

export type MetricKey = keyof ModelMetrics | 'train_seconds' | 'size_bytes';
export interface Column {
  key: MetricKey;
  label: string;
  short: string;
  hint: string;
  better: 'low' | 'high';
  priority: number;
}

export const COLUMNS: Column[] = [
  { key: 'cost_per_1000', label: 'Цена / 1 000', short: 'Цена\n/ 1 000', hint: 'Цена ошибок на 1 000 прогнозов', better: 'low', priority: 1 },
  { key: 'sensitivity', label: 'Sensitivity / TPR', short: 'Sensitivity\nTPR', hint: 'Доля дефицитов, о которых предупредили', better: 'high', priority: 2 },
  { key: 'precision', label: 'Precision (+)', short: 'Precision\n(+)', hint: 'Доля предупреждений, которые сбылись', better: 'high', priority: 3 },
  { key: 'average_precision', label: 'Average Precision', short: 'Average\nPrecision', hint: 'Средняя точность по приростам полноты', better: 'high', priority: 4 },
  { key: 'specificity', label: 'Specificity / TNR', short: 'Specificity\nTNR', hint: 'Доля верных прогнозов среди случаев без дефицита', better: 'high', priority: 5 },
  { key: 'npv', label: 'NPV', short: 'NPV', hint: 'Доля верных среди прогнозов «хватит»', better: 'high', priority: 6 },
  { key: 'mcc', label: 'MCC', short: 'MCC', hint: 'Коэффициент корреляции Мэтьюса', better: 'high', priority: 7 },
  { key: 'brier_score', label: 'Brier Score', short: 'Brier\nScore', hint: 'Средний квадрат ошибки вероятности', better: 'low', priority: 8 },
  { key: 'brier_skill_score', label: 'Brier Skill Score', short: 'Brier\nSkill', hint: 'Выигрыш по Brier против постоянной доли', better: 'high', priority: 9 },
  { key: 'f05', label: 'F0.5 · дефицит', short: 'F0.5\nдефицит', hint: 'F-мера с упором на точность для дефицита', better: 'high', priority: 11 },
  { key: 'f2', label: 'F2.0 · дефицит', short: 'F2.0\nдефицит', hint: 'F-мера с упором на полноту для дефицита', better: 'high', priority: 12 },
  { key: 'f05_neg', label: 'F0.5 · наличие', short: 'F0.5\nналичие', hint: 'F-мера с упором на точность для наличия', better: 'high', priority: 13 },
  { key: 'f2_neg', label: 'F2.0 · наличие', short: 'F2.0\nналичие', hint: 'F-мера с упором на полноту для наличия', better: 'high', priority: 14 },
  { key: 'roc_auc', label: 'ROC-AUC', short: 'ROC-AUC', hint: 'Качество ранжирования по риску', better: 'high', priority: 15 },
  { key: 'f1', label: 'F1', short: 'F1', hint: 'Гармоническое среднее точности и полноты', better: 'high', priority: 16 },
  { key: 'ece', label: 'ECE', short: 'ECE', hint: 'Ошибка калибровки вероятностей', better: 'low', priority: 17 },
  { key: 'train_seconds', label: 'Время обучения', short: 'Время\nобучения', hint: 'Без подготовки признаков', better: 'low', priority: 10 },
  { key: 'size_bytes', label: 'Размер модели', short: 'Размер\nмодели', hint: 'Файл на диске', better: 'low', priority: 18 },
];

export const value = (m: ModelRow, key: MetricKey): number | null => {
  const v = key === 'train_seconds' || key === 'size_bytes' ? m[key] : m.metrics[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

export const show = (key: MetricKey, v: number | null) =>
  key === 'train_seconds' ? duration(v) : key === 'size_bytes' ? bytes(v) : number(v, key === 'cost_per_1000' ? 2 : 4);

export function sortModels(models: ModelRow[], key: MetricKey, reverse = false): ModelRow[] {
  const column = COLUMNS.find(c => c.key === key)!;
  const sign = (column.better === 'low' ? 1 : -1) * (reverse ? -1 : 1);
  return [...models].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'model' ? -1 : 1;
    const x = value(a, key);
    const y = value(b, key);
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return sign * (x - y);
  });
}

// В кратком режиме выбранная для сортировки метрика всегда видна.
export function visibleColumns(width: number, all: boolean, sort: MetricKey) {
  if (all) return COLUMNS;
  const limit = width < 600 ? 4 : width < 760 ? 5 : width < 940 ? 7 : width < 1160 ? 10 : 14;
  const cols = [...COLUMNS].sort((a, b) => a.priority - b.priority).slice(0, limit);
  const target = COLUMNS.find(c => c.key === sort);
  if (target && !cols.includes(target)) cols[cols.length - 1] = target;
  return COLUMNS.filter(c => cols.includes(c));
}
