import { describe, expect, it } from 'vitest';
import { clampHorizon, reportDates, scenarioDate } from '../src/lib/reportDates';
import { costAt } from '../src/features/monitoring/CostTuner';
import { sortModels } from '../src/features/monitoring/ModelTable';
import { duration, number, percent, plural, riskLevel, slotTime } from '../src/lib/format';
import report from '../src/mocks/fixtures/report.json';
import type { Report } from '../src/api/types';

const data = report as unknown as Report;

describe('форматирование', () => {
  it('слот 0 — поставка в 06:00, слот 18 — полночь', () => {
    expect([slotTime(0), slotTime(17), slotTime(18), slotTime(23)]).toEqual(['06:00', '23:00', '00:00', '05:00']);
  });
  it('пустые значения не превращаются в ноль', () => {
    expect(number(null)).toBe('—');
    expect(percent(undefined)).toBe('—');
  });
  it('склоняет и округляет', () => {
    expect([1, 3, 11, 25].map((n) => plural(n, 'a', 'b', 'c'))).toEqual(['a', 'b', 'c', 'c']);
    expect(duration(119.7)).toBe('2 мин');
    expect(duration(99)).toBe('1 мин 39 с');
    expect(number(-1.5, 1)).toBe('−1,5');
  });
  it('уровень риска считается от порога', () => {
    expect([0.1, 0.2, 0.6].map((p) => riskLevel(p, 1 / 6))).toEqual(['low', 'medium', 'high']);
  });
});

describe('таблица моделей', () => {
  it('правила без обучения всегда ниже моделей', () => {
    const kinds = sortModels(data.models, 'sensitivity').map((m) => m.kind);
    expect(kinds.lastIndexOf('model')).toBeLessThan(kinds.indexOf('baseline'));
  });
  it('сортирует от лучшего к худшему с учётом направления метрики', () => {
    const models = data.models.filter((m) => m.kind === 'model');
    const cost = sortModels(models, 'cost_per_1000').map((m) => m.metrics.cost_per_1000);
    const auc = sortModels(models, 'roc_auc').map((m) => m.metrics.roc_auc!);
    expect(cost).toEqual([...cost].sort((a, b) => a - b));
    expect(auc).toEqual([...auc].sort((a, b) => b - a));
  });
});

it('цена при пороге 0 — все ложные тревоги, при 1 — все пропуски', () => {
  const sweep = data.threshold_sweep;
  const first = sweep[0];
  expect(costAt(first, 5)).toBeCloseTo((first.fp * 1000) / (first.fp + first.tp), 6);
  const last = sweep[sweep.length - 1];
  expect(costAt(last, 5)).toBeCloseTo((last.fn * 5000) / (last.fn + last.tn), 6);
});

it('горизонт начинается с даты прогноза и корректно пересекает границы месяцев и года', () => {
  expect(scenarioDate('2025-07-21', 1)).toBe('2025-07-21');
  expect(scenarioDate('2025-07-21', 7)).toBe('2025-07-27');
  expect(scenarioDate('2025-07-21', 30)).toBe('2025-08-19');
  expect(scenarioDate('2025-12-30', 5)).toBe('2026-01-03');
  expect(scenarioDate('2024-02-28', 3)).toBe('2024-03-01');
});

it('для полного периода 05.06.2023–20.07.2025 отсечение 21 мая, прогноз включительно по 20 июня', () => {
  const instance: Report = {
    ...data, asof: '2025-05-21', target_date: '2025-05-22',
    splits: { ...data.splits, train: { ...data.splits.train, start: '2023-06-05', end: '2025-03-31' } },
    holdout: { ...data.holdout!, origin: '2025-05-21', first: '2025-05-22', last: '2025-06-20', days: 30, latest_observed: '2025-07-20', evaluation_through: '2025-06-21' },
  };
  const dates = reportDates(instance);
  expect(dates).toEqual({ trainingStart: '2023-06-05', cutoff: '2025-05-21', forecastStart: '2025-05-22', forecastEnd: '2025-06-20', maxDays: 30 });
  expect(scenarioDate(dates.forecastStart, 7)).toBe('2025-05-28');
  expect(scenarioDate(dates.forecastStart, clampHorizon(31, dates.maxDays))).toBe('2025-06-20');
  expect(scenarioDate(dates.forecastStart, clampHorizon(0, dates.maxDays))).toBe('2025-05-22');
  expect(reportDates({ ...instance, holdout: { ...instance.holdout!, last: '2025-06-10' } }).maxDays).toBe(20);
});
