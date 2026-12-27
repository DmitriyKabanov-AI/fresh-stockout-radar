import type { ModelMetrics, ModelRow } from '../../api/types';
import { bytes, duration, number, percent } from '../../lib/format';

export type MetricKey = keyof ModelMetrics | 'train_seconds' | 'size_bytes' | 'inference_ms_per_1000' | 'validation_cost';
export interface Column {
  key: MetricKey;
  label: string;
  short: string;
  hint: string;
  better: 'low' | 'high' | 'neutral';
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
  { key: 'validation_cost', label: 'Цена · Validation', short: 'Цена\nValidation', hint: 'Цена на независимой части Calibration; критерий выбора до Test', better: 'low', priority: 30 },
  { key: 'accuracy', label: 'Accuracy', short: 'Accuracy', hint: 'Доля всех правильных решений', better: 'high', priority: 31 },
  { key: 'balanced_accuracy', label: 'Balanced Accuracy', short: 'Balanced\nAccuracy', hint: 'Среднее TPR и TNR', better: 'high', priority: 32 },
  { key: 'fpr', label: 'FPR', short: 'FPR', hint: 'FP / (FP + TN): доля ложных тревог среди наличия', better: 'low', priority: 33 },
  { key: 'fnr', label: 'FNR', short: 'FNR', hint: 'FN / (FN + TP): доля пропущенных дефицитов', better: 'low', priority: 34 },
  { key: 'fdr', label: 'FDR', short: 'FDR', hint: 'FP / (TP + FP): доля ошибочных предупреждений', better: 'low', priority: 35 },
  { key: 'forate', label: 'FOR', short: 'FOR', hint: 'FN / (TN + FN): доля пропусков среди прогнозов наличия', better: 'low', priority: 36 },
  { key: 'f1_neg', label: 'F1 · наличие', short: 'F1\nналичие', hint: 'Гармоническое среднее NPV и TNR', better: 'high', priority: 37 },
  { key: 'macro_f1', label: 'Macro F1', short: 'Macro\nF1', hint: 'Среднее F1 обоих классов', better: 'high', priority: 38 },
  { key: 'gmean', label: 'G-Mean', short: 'G-Mean', hint: 'Корень из произведения TPR и TNR', better: 'high', priority: 39 },
  { key: 'kappa', label: 'Cohen Kappa', short: 'Cohen\nKappa', hint: 'Согласие с поправкой на случайное', better: 'high', priority: 40 },
  { key: 'youden_j', label: 'Youden J', short: 'Youden J', hint: 'TPR + TNR − 1', better: 'high', priority: 41 },
  { key: 'log_loss', label: 'Log Loss', short: 'Log Loss', hint: 'Логарифмическая потеря вероятностей', better: 'low', priority: 42 },
  { key: 'alert_share', label: 'Доля предупреждений', short: 'Доля\nтревог', hint: '(TP + FP) / N; нагрузка закупки, не цель сама по себе', better: 'neutral', priority: 43 },
  { key: 'prevalence', label: 'Доля фактических дефицитов', short: 'Доля\nдефицитов', hint: '(TP + FN) / N, одинаковая выборка для всех', better: 'neutral', priority: 44 },
  { key: 'tp', label: 'TP · найдено', short: 'TP', hint: 'Верно предупреждённые дефициты', better: 'high', priority: 45 },
  { key: 'tn', label: 'TN · наличие', short: 'TN', hint: 'Верно предсказанное наличие', better: 'high', priority: 46 },
  { key: 'fp', label: 'FP · ложная тревога', short: 'FP', hint: 'Ложные тревоги', better: 'low', priority: 47 },
  { key: 'fn', label: 'FN · пропуск', short: 'FN', hint: 'Пропущенные дефициты', better: 'low', priority: 48 },
  { key: 'n', label: 'N · наблюдений', short: 'N', hint: 'Число прогнозов с фактом', better: 'neutral', priority: 49 },
  { key: 'inference_ms_per_1000', label: 'Инференс, мс / 1000', short: 'Инференс\nмс / 1000', hint: 'Время predict + Platt на полном месячном прогнозе на 1000 строк, без ETL', better: 'low', priority: 50 },
  { key: 'train_seconds', label: 'Время обучения', short: 'Время\nобучения', hint: 'Без подготовки признаков', better: 'low', priority: 10 },
  { key: 'size_bytes', label: 'Размер модели', short: 'Размер\nмодели', hint: 'Файл на диске', better: 'low', priority: 18 },
];

const finite = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const divide = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && b > 0 ? a / b : null;
export const TEST_COLUMNS = COLUMNS.filter(c => !['validation_cost', 'train_seconds', 'size_bytes', 'inference_ms_per_1000'].includes(c.key));

export function relativeCost(row: ModelRow, models: ModelRow[]): number | null {
  const base = models.find(m => m.kind === 'baseline' && m.key === 'never');
  const cost = value(row, 'cost_per_1000');
  const reference = base && value(base, 'cost_per_1000');
  return reference != null && reference > 0 && cost !== null ? cost / reference - 1 : null;
}
export const value = (m: ModelRow, key: MetricKey): number | null => {
  // Selection and resource measurements are separate from Test.
  if (key === 'validation_cost') return finite(m.validation?.cost_per_1000);
  if (key === 'train_seconds' || key === 'size_bytes' || key === 'inference_ms_per_1000') return finite(m[key]);
  // Probability-based metrics come from the backend; do not reconstruct from rounded curves.
  // Persisted test measurements take precedence; derive absent confusion metrics for old reports.
  if (Object.prototype.hasOwnProperty.call(m.metrics, key)) {
    const saved = m.metrics[key as keyof ModelMetrics];
    return typeof saved === 'number' && Number.isFinite(saved) ? saved : null;
  }
  const { tp, tn, fp, fn } = m.metrics;
  const n = tp + tn + fp + fn;
  const tpr = divide(tp, tp + fn), tnr = divide(tn, tn + fp);
  const f1neg = divide(2 * tn, 2 * tn + fn + fp);
  const f1pos = divide(2 * tp, 2 * tp + fp + fn);
  const chance = n ? ((tp + fp) * (tp + fn) + (tn + fn) * (tn + fp)) / n ** 2 : 1;
  let v: number | null | undefined;
  switch (key) {
    case 'n': v = n; break;
    case 'accuracy': v = divide(tp + tn, n); break;
    case 'sensitivity': v = tpr; break;
    case 'specificity': v = tnr; break;
    case 'precision': v = divide(tp, tp + fp); break;
    case 'npv': v = divide(tn, tn + fn); break;
    case 'alert_share': v = divide(tp + fp, n); break;
    case 'f1': v = f1pos ?? 0; break;
    case 'balanced_accuracy': v = tpr === null || tnr === null ? null : (tpr + tnr) / 2; break;
    case 'fpr': v = divide(fp, fp + tn); break;
    case 'fnr': v = divide(fn, fn + tp); break;
    case 'fdr': v = divide(fp, fp + tp); break;
    case 'forate': v = divide(fn, fn + tn); break;
    case 'f1_neg': v = f1neg; break;
    case 'macro_f1': v = f1neg === null || f1pos === null ? null : (f1pos + f1neg) / 2; break;
    case 'gmean': v = tpr === null || tnr === null ? null : Math.sqrt(tpr * tnr); break;
    case 'youden_j': v = tpr === null || tnr === null ? null : tpr + tnr - 1; break;
    case 'kappa': v = n && chance !== 1 ? ((tp + tn) / n - chance) / (1 - chance) : null; break;
    case 'prevalence': v = divide(tp + fn, n); break;
    default: v = m.metrics[key];
  }
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

export const show = (key: MetricKey, v: number | null) =>
  key === 'train_seconds' ? duration(v) : key === 'size_bytes' ? bytes(v) :
  ['alert_share', 'prevalence'].includes(key) ? percent(v, 2) :
  number(v, ['tp','tn','fp','fn','n'].includes(key) ? 0 :
    ['cost_per_1000','validation_cost','inference_ms_per_1000'].includes(key) ? 2 : 4);

export function sortModels(models: ModelRow[], key: MetricKey, reverse = false): ModelRow[] {
  const column = COLUMNS.find(c => c.key === key)!;
  const sign = (column.better === 'high' ? -1 : 1) * (reverse ? -1 : 1);
  return [...models].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'model' ? -1 : 1;
    const x = value(a, key);
    const y = value(b, key);
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return sign * (x - y);
  });
}

// Все метрики видны при любой ширине; на десктопе горизонтальная прокрутка.
export function visibleColumns(_width: number, _all: boolean, _sort: MetricKey) {
  return COLUMNS;
}
