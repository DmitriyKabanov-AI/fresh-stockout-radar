import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ModelRow, Report } from '../src/api/types';
import fixture from '../src/mocks/fixtures/report.json';
import { classificationRates, forecastDays, ksPoints, onsetErrors, probabilityDistribution, thresholdData } from '../src/features/monitoring/diagnosticData';
import { ForecastQuality, ModelDiagnostics } from '../src/features/monitoring/DiagnosticCharts';

const report = fixture as unknown as Report;
const champion = report.models.find(m => m.key === report.champion)!;
const other = report.models.find(m => m.key !== report.champion && m.curves)!;

describe('Диагностика модели', () => {
  it('нормирует распределение внутри классов по сохранённым группам', () => {
    const bins = probabilityDistribution(champion);
    expect(bins).toHaveLength(10);
    expect(bins.reduce((sum, b) => sum + b.pos, 0)).toBe(champion.metrics.tp + champion.metrics.fn);
    expect(bins.reduce((sum, b) => sum + b.neg, 0)).toBe(champion.metrics.fp + champion.metrics.tn);
    expect(bins.reduce((sum, b) => sum + (b.positive ?? 0), 0)).toBeCloseTo(1);
    expect(bins.reduce((sum, b) => sum + (b.negative ?? 0), 0)).toBeCloseTo(1);
  });

  it('использует сохранённый sweep только для рабочей модели', () => {
    const actual = thresholdData(report, champion);
    expect(actual.approximate).toBe(false);
    expect(actual.rows).toEqual(report.threshold_sweep);
    const estimated = thresholdData(report, other);
    expect(estimated.approximate).toBe(true);
    expect(estimated.rows[0].tp).toBe(other.metrics.tp + other.metrics.fn);
    expect(estimated.rows[0].fp).toBe(other.metrics.fp + other.metrics.tn);
    expect(estimated.rows[100].fn).toBe(other.metrics.tp + other.metrics.fn);
    expect(ksPoints(actual.rows).every(p => p.ks !== null && p.ks >= 0 && p.ks <= 1)).toBe(true);
    expect(ksPoints([{ threshold: .5, tp: 80, fp: 20, tn: 80, fn: 20 }])[0].ks).toBeCloseTo(.6);
  });

  it('не делит на ноль и сохраняет неопределённые метрики', () => {
    const rates = classificationRates({ threshold: 1, tp: 0, fp: 0, tn: 30, fn: 70 });
    expect(rates).toMatchObject({ precision: null, recall: 0, specificity: 1, accuracy: .3, mcc: 0 });
  });

  it('переключает все три вида и явно обозначает приближённые данные', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ModelDiagnostics report={report} model={champion} />);
    const panel = screen.getByRole('region', { name: 'Диагностика модели' });
    expect(within(panel).getByRole('img', { name: /Распределение вероятностей/ })).toBeVisible();
    await user.click(within(panel).getByRole('button', { name: 'KS curve' }));
    expect(within(panel).getByRole('img', { name: /KS curve/ })).toBeVisible();
    expect(within(panel).getByText(/По сохранённой сетке/)).toBeVisible();
    await user.click(within(panel).getByRole('button', { name: 'Метрики от порога' }));
    expect(within(panel).getByRole('img', { name: /Метрики классификации от порога/ })).toBeVisible();
    rerender(<ModelDiagnostics report={report} model={other} />);
    expect(within(panel).getByText(/Приближённо/)).toBeVisible();
    const baseline = report.models.find(m => !m.curves)!;
    rerender(<ModelDiagnostics report={report} model={baseline} />);
    expect(within(panel).getByRole('status')).toHaveTextContent('не сохранены');
  });
});

describe('Качество прогнозирования', () => {
  it('использует совпавшие пары и не заменяет неизвестный факт нулём', () => {
    const holdout = report.holdout!;
    const row = holdout.daily_by_model[champion.key][0];
    const changed = { ...report, holdout: { ...holdout, daily_by_model: { [champion.key]: [
      { ...row, n: 20, actual: 10, matched_expected: 8, expected: 999, tp: 6, fp: 3, tn: 7, fn: 4 },
      { ...row, horizon: 2, n: 0, actual: null, matched_expected: null },
    ] } } };
    const days = forecastDays(changed, champion);
    expect(days).toHaveLength(30);
    expect(days[0]).toMatchObject({ predicted: .4, actual: .5, rates: { accuracy: .65, recall: .6, specificity: .7 } });
    expect(days[1]).toMatchObject({ actual: null, predicted: null, rates: null });
    expect(days[29].rates).toBeNull();
  });

  it('не подменяет отсутствующий MAE выбранной модели метрикой рабочей', () => {
    const models: ModelRow[] = report.models.map(m => ({ ...m, numeric: { onset_mae: m.key === other.key ? 0 : null } }));
    const rows = onsetErrors({ ...report, models });
    expect(rows.find(r => r.key === other.key)?.mae).toBe(0);
    expect(rows.find(r => r.key === champion.key)).toBeUndefined();
  });

  it('переключает три графика и сохраняет выбранную модель', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ForecastQuality report={report} model={champion} />);
    const panel = screen.getByRole('region', { name: 'Качество прогнозирования' });
    expect(within(panel).getByRole('img', { name: /Качество по горизонту/ })).toBeVisible();
    await user.click(within(panel).getByRole('button', { name: 'Прогноз / факт' }));
    expect(within(panel).getByRole('img', { name: /Средний риск и фактическая доля/ })).toBeVisible();
    rerender(<ForecastQuality report={report} model={other} />);
    expect(within(panel).getByText(new RegExp(other.name))).toBeVisible();
    await user.click(within(panel).getByRole('button', { name: 'Ошибка часа начала' }));
    expect(within(panel).getByRole('img', { name: /MAE часа начала/ })).toBeVisible();
    expect(within(panel).getByText(/Разбивка ошибки по часам/)).toBeVisible();
  });
});
