import type { HoldoutDay, ModelMetrics, ModelRow, Report } from '../../api/types';
import { bytes, duration, number, percent } from '../../lib/format';

export type MetricKey = NumericKey | keyof ModelMetrics | 'train_seconds' | 'size_bytes' | 'inference_ms_per_1000' | 'validation_cost';
export interface Column {
  key: MetricKey;
  label: string;
  short: string;
  hint: string;
  better: 'low' | 'high' | 'neutral';
  priority: number;
}

const originalColumns: Column[] = [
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
  { key: 'inference_ms_per_1000', label: 'Инференс, мс / 1000', short: 'Инференс\nмс / 1000', hint: 'Расчёт риска на 1000 строк месячной сетки. Для моделей включает Platt, для правил измерено выполнение правила', better: 'low', priority: 50 },
  { key: 'train_seconds', label: 'Время обучения', short: 'Время\nобучения', hint: 'Обучение классификатора без подготовки признаков и вспомогательных регрессий. Правила не обучаются', better: 'low', priority: 10 },
  { key: 'size_bytes', label: 'Размер модели', short: 'Размер\nмодели', hint: 'Размер файла классификатора. У правил нет обученных весов', better: 'low', priority: 18 },
];

const finite = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const divide = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && b > 0 ? a / b : null;
// Регрессии оцениваются на ML Test, прогноз по дням — на закрытом месяце.
// Независимая сверка Spark проверяет 35 метрик классификации.
const numericColumns = [
  ['forecast_mae', 'MAE · прогноз, поз./день', 'MAE\nпрогноз', 'Средняя абсолютная ошибка числа позиций с дефицитом за день', 'low'],
  ['forecast_rmse', 'RMSE · прогноз, поз./день', 'RMSE\nпрогноз', 'Корень из средней квадратичной ошибки числа позиций за день', 'low'],
  ['forecast_wape', 'WAPE · прогноз', 'WAPE\nпрогноз', 'Сумма абсолютных ошибок по дням, делённая на суммарный факт', 'low'],
  ['forecast_bias', 'Bias · прогноз, поз./день', 'Bias\nпрогноз', 'Среднее отклонение за день. Плюс означает завышение, минус — занижение', 'neutral'],
  ['forecast_smape', 'sMAPE · прогноз', 'sMAPE\nпрогноз', 'Среднее 2 × |прогноз − факт| / (|прогноз| + |факт|). При двух нулях ошибка равна нулю', 'low'],
  ['forecast_r2', 'R² · прогноз', 'R²\nпрогноз', 'Коэффициент детерминации по дням месяца. При постоянном факте не определён', 'high'],
  ['forecast_days', 'Прогноз · дней с фактом', 'Дней\nс фактом', 'Число дней с наблюдаемым фактом и прогнозом для тех же позиций', 'neutral'],
  ['forecast_mae_1_7', 'MAE · дни 1–7, поз./день', 'MAE\nдни 1–7', 'Средняя абсолютная ошибка числа позиций за первые 7 дней', 'low'],
  ['forecast_mae_8_14', 'MAE · дни 8–14, поз./день', 'MAE\nдни 8–14', 'Средняя абсолютная ошибка числа позиций за дни 8–14', 'low'],
  ['forecast_mae_15_30', 'MAE · дни 15–30, поз./день', 'MAE\nдни 15–30', 'Средняя абсолютная ошибка числа позиций за дни 15–30', 'low'],
  ['duration_mae', 'MAE · длительность, ч', 'MAE\nдлит., ч', 'Средняя абсолютная ошибка прогноза часов дефицита на позицию', 'low'],
  ['duration_rmse', 'RMSE · длительность, ч', 'RMSE\nдлит., ч', 'Корень из средней квадратичной ошибки длительности дефицита', 'low'],
  ['duration_wape', 'WAPE · длительность', 'WAPE\nдлит.', 'Сумма абсолютных ошибок длительности относительно суммы фактических часов дефицита', 'low'],
  ['duration_bias', 'Bias · длительность, ч', 'Bias\nдлит., ч', 'Среднее отклонение прогноза длительности от факта, в часах', 'neutral'],
  ['onset_mae', 'MAE · начало дефицита, ч', 'MAE\nначало, ч', 'Средняя абсолютная ошибка часа начала при фактическом дефиците', 'low'],
  ['onset_within_1h', 'Начало дефицита · ±1 ч', 'Начало\n±1 ч', 'Доля попаданий в пределах одного часа при фактическом дефиците', 'high'],
  ['demand_mae', 'MAE · спрос, норм. ед.', 'MAE\nспрос', 'Средняя абсолютная ошибка почасового спроса в часы наличия товара', 'low'],
  ['demand_rmse', 'RMSE · спрос, норм. ед.', 'RMSE\nспрос', 'Корень из средней квадратичной ошибки почасового спроса в часы наличия', 'low'],
  ['demand_wape', 'WAPE · спрос', 'WAPE\nспрос', 'Сумма абсолютных ошибок относительно суммы продаж в часы наличия', 'low'],
  ['demand_bias', 'Bias · спрос, норм. ед.', 'Bias\nспрос', 'Среднее отклонение прогноза от нормализованных продаж в часы наличия', 'neutral'],
] as const;

type NumericKey = typeof numericColumns[number][0];
type NumericScores = Partial<Record<NumericKey, number | null>>;


const extra: Column[] = numericColumns.map(([key, label, short, text, better], index) => {
  const forecast = key.startsWith('forecast_');
  return {
    key, label, short, better, priority: 60 + index,
    hint: text + (forecast
      ? '. Отдельный месяц, только пары с известным фактом'
      : key.startsWith('duration_')
        ? '. ML Test. Вероятность этой модели × ожидаемое число часов при дефиците'
        : '. ML Test. Отдельная регрессия для сравнения с учётом риска этой строки'),
  };
});

// Не смешиваем исходные показатели и добавленные вычисления в SparkPanel.
export const TEST_COLUMNS = originalColumns.filter(c =>
  !['validation_cost', 'train_seconds', 'size_bytes', 'inference_ms_per_1000'].includes(c.key));
export const COLUMNS = [...originalColumns.slice(0, 5), ...extra, ...originalColumns.slice(5)];

export function dailyErrors(rows?: HoldoutDay[]): NumericScores {
  if (!rows) return {};
  const samples = rows.flatMap(({ horizon, n, matched_expected, actual }) => {
    // Полный expected включает позиции без факта и для сравнения не подходит.
    if (!(n > 0) || finite(matched_expected) === null || finite(actual) === null) return [];
    return [{ horizon, actual: actual!, predicted: matched_expected!, error: matched_expected! - actual! }];
  });
  const count = samples.length;
  if (!count) return { forecast_days: 0 };
  const total = samples.reduce((s, d) => s + d.actual, 0);
  const mean = total / count;
  const variation = samples.reduce((s, d) => s + (d.actual - mean) ** 2, 0);
  const squared = samples.reduce((s, d) => s + d.error ** 2, 0);
  const absolute = samples.reduce((s, d) => s + Math.abs(d.error), 0);
  const band = (start: number, end: number) => {
    const days = samples.filter(d => d.horizon >= start && d.horizon <= end);
    return divide(days.reduce((s, d) => s + Math.abs(d.error), 0), days.length);
  };
  return {
    forecast_days: count,
    forecast_mae: absolute / count,
    forecast_rmse: Math.sqrt(squared / count),
    forecast_wape: divide(absolute, total),
    forecast_bias: samples.reduce((s, d) => s + d.error, 0) / count,
    forecast_smape: samples.reduce((s, d) => {
      const scale = Math.abs(d.predicted) + Math.abs(d.actual);
      return s + (scale ? 2 * Math.abs(d.error) / scale : 0);
    }, 0) / count,
    forecast_r2: variation ? 1 - squared / variation : null,
    forecast_mae_1_7: band(1, 7),
    forecast_mae_8_14: band(8, 14),
    forecast_mae_15_30: band(15, 30),
  };
}

export function comparisonRows(report: Report): ModelRow[] {
  return report.models.map(row => {
    // Respect explicit nulls from the current run. Never replace them with champion scores.
    if (row.numeric) return row;
    // Compatibility for reports produced before the per-model benchmark.
    const numeric = dailyErrors(report.holdout?.daily_by_model?.[row.key]);
    if (row.key === report.champion) {
      const hours = report.duration?.model;
      const demand = report.demand;
      const onset = report.onset?.model;
      if (hours?.n > 0) {
        numeric.duration_mae = hours.mae;
        numeric.duration_rmse = hours.rmse;
        numeric.duration_wape = hours.wape;
        numeric.duration_bias = hours.bias;
      }
      if (onset?.n > 0) {
        numeric.onset_mae = onset.mae;
        numeric.onset_within_1h = onset.within_1h;
      }
      if (demand?.n > 0) {
        numeric.demand_mae = demand.mae;
        numeric.demand_rmse = demand.rmse;
        numeric.demand_wape = demand.wape;
        numeric.demand_bias = demand.bias;
      }
    }
    return { ...row, numeric };
  });
}

export function relativeCost(row: ModelRow, models: ModelRow[]): number | null {
  const base = models.find(m => m.kind === 'baseline' && m.key === 'never');
  const cost = value(row, 'cost_per_1000');
  const reference = base && value(base, 'cost_per_1000');
  return reference != null && reference > 0 && cost !== null ? cost / reference - 1 : null;
}
export const value = (m: ModelRow, key: MetricKey): number | null => {
  if (m.numeric && Object.prototype.hasOwnProperty.call(m.numeric, key)) {
    return finite(m.numeric[key as NumericKey]);
  }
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
    default: return null;
  }
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

// Keep numeric nulls for sorting, ranking and Spark comparisons. Only the table
// and its human-readable export distinguish an undefined ratio from an old run.
export function missingMetric(m: ModelRow, key: MetricKey) {
  if (['train_seconds', 'size_bytes', 'inference_ms_per_1000'].includes(key) ||
      (numericColumns.some(([k]) => k === key) && !Object.prototype.hasOwnProperty.call(m.numeric ?? {}, key)))
    return { label: 'нет данных', hint: 'Нет в сохранённом отчёте. Запустите новый расчёт ML' };
  const hint = key === 'npv' || key === 'forate' ? 'Нет прогнозов наличия, TN + FN = 0'
    : key === 'precision' || key === 'fdr' ? 'Нет предупреждений, TP + FP = 0'
    : key === 'forecast_r2' ? 'Нет изменчивости факта по дням'
    : key.endsWith('_wape') ? 'Нет наблюдений или сумма факта равна нулю'
    : 'Недостаточно наблюдений или знаменатель равен нулю';
  return { label: 'н/о', hint };
}

export const show = (key: MetricKey, v: number | null) =>
  key === 'inference_ms_per_1000' && v !== null && v > 0 && v < .01 ? '<0,01' :
  key === 'train_seconds' ? duration(v) : key === 'size_bytes' ? bytes(v) :
  ['alert_share', 'prevalence', 'forecast_smape', 'onset_within_1h'].includes(key) || key.endsWith('_wape') ? percent(v, 2) :
  key === 'forecast_days' ? number(v) :
  (key.startsWith('forecast_') && key !== 'forecast_r2') || key.startsWith('duration_') || key === 'onset_mae' ? number(v, 2) :
  number(v, ['tp','tn','fp','fn','n'].includes(key) ? 0 :
    ['cost_per_1000','validation_cost','inference_ms_per_1000'].includes(key) ? 2 : 4);

export function sortModels<T extends ModelRow>(models: T[], key: MetricKey, reverse = false): T[] {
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

// Keep the sorting column in view even after closing the full table.
const compact: MetricKey[] = [
  'cost_per_1000', 'forecast_mae', 'duration_mae', 'precision', 'sensitivity', 'forecast_wape',
  'specificity', 'average_precision', 'train_seconds', 'forecast_rmse', 'roc_auc', 'demand_mae',
  'brier_score', 'mcc', 'onset_mae', 'forecast_bias',
];

export function visibleColumns(width: number, all: boolean, sort: MetricKey) {
  if (all) return COLUMNS;
  const count = width < 530 ? 6 : Math.max(4, Math.floor((width - 182) / 93));
  const shown = compact.slice(0, count);
  if (!shown.includes(sort)) shown[shown.length - 1] = sort;
  return COLUMNS.filter(c => shown.includes(c.key));
}
