import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Eda, HoldoutDay, Report } from '../src/api/types';
import { ModelTable } from '../src/features/monitoring/ModelTable';
import { COLUMNS, TEST_COLUMNS, comparisonRows, dailyErrors, relativeCost, sortModels, visibleColumns, value } from '../src/features/monitoring/modelMetrics';
import { makeCsv } from '../src/features/monitoring/ReportTools';
import { SparkPanel } from '../src/features/monitoring/SparkPanel';
import raw from '../src/mocks/fixtures/report.json';
import analysis from '../src/mocks/fixtures/eda.json';

vi.mock('../src/api/client', () => ({ useLinks: () => ({ data: { spark: '/master' } }) }));

const report = raw as unknown as Report;
const eda = analysis as unknown as Eda;

describe('Сравнение моделей', () => {
  it('полный режим показывает все метрики, краткий сохраняет цену и активную сортировку', () => {
    for (const width of [320, 650, 800, 1100, 1300]) {
      for (const c of COLUMNS) {
        const keys = visibleColumns(width, false, c.key).map(col => col.key);
        expect(visibleColumns(width, true, c.key)).toEqual(COLUMNS);
        expect(keys.length).toBeLessThan(COLUMNS.length);
        expect(keys).toContain(c.key);
        expect(keys).toContain('cost_per_1000');
        expect(new Set(keys).size).toBe(keys.length);
      }
    }
  });

  it('в обоих направлениях сортировки пустые значения остаются в конце группы', () => {
    for (const reverse of [true, false]) {
      const rows = sortModels(report.models, 'precision', reverse);
      expect(rows.at(-1)?.key).toBe('never');
      expect(rows[0].kind).toBe('model');
    }
  });

  it('раскрывает все метрики, меняет порядок и позволяет выбрать строку', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<ModelTable report={report} selected={report.champion} onSelect={onSelect} />);
    expect(screen.getAllByRole('columnheader').length).toBeLessThan(COLUMNS.length + 1);
    expect(screen.getByText('Рабочая модель')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /MAE · прогноз/ })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Все метрики' }));
    expect(screen.getAllByRole('columnheader')).toHaveLength(COLUMNS.length + 1);
    await user.click(screen.getByRole('button', { name: 'Average Precision' }));
    const th = screen.getByRole('columnheader', { name: 'Average Precision' });
    expect(th).toHaveAttribute('aria-sort', 'descending');
    await user.click(within(th).getByRole('button'));
    expect(th).toHaveAttribute('aria-sort', 'ascending');
    const rf = screen.getByRole('button', { name: 'Random Forest' }).closest('tr')!;
    await user.click(within(rf).getAllByRole('cell')[2]);
    expect(onSelect).toHaveBeenLastCalledWith('random_forest');
    expect(screen.getByRole('button', { name: 'Всегда «хватит»' }).closest('tr')!.querySelector('[data-best=true]')).toBeNull();
  });

  it('считает прогноз по совпавшим парам, пропускает неизвестный факт и сохраняет нулевой', () => {
    const day = (horizon: number, matched_expected: number | null, actual: number | null, n = 20) =>
      ({ horizon, n, actual, matched_expected, expected: 999 } as HoldoutDay);
    const scores = dailyErrors([day(1, 4, 2), day(2, null, null, 0), day(8, 2, 6), day(20, 0, 0)]);
    expect(scores.forecast_days).toBe(3);
    expect(scores.forecast_mae).toBe(2);
    expect(scores.forecast_rmse).toBeCloseTo(Math.sqrt(20 / 3));
    expect(scores.forecast_wape).toBeCloseTo(0.75);
    expect(scores.forecast_smape).toBeCloseTo((2 / 3 + 1) / 3);
    expect(scores.forecast_bias).toBeCloseTo(-2 / 3);
    expect(scores.forecast_r2).toBeCloseTo(1 - 20 / (40 - 64 / 3));
    expect(scores.forecast_mae_1_7).toBe(2);
    expect(scores.forecast_mae_8_14).toBe(4);
    expect(scores.forecast_mae_15_30).toBe(0);
    expect(dailyErrors([day(1, 1, 0)])).toMatchObject({forecast_wape: null, forecast_r2: null, forecast_mae_8_14: null});
    expect(dailyErrors([day(1, 0, 0, 0)])).toEqual({forecast_days: 0});
    expect(dailyErrors(undefined)).toEqual({});
  });

  it('для старого отчёта сохраняет только известные показатели рабочего расчёта', () => {
    const rows = comparisonRows(report);
    const current = rows.find(m => m.key === report.champion)!;
    expect(value(current, 'duration_rmse')).toBe(report.duration.model.rmse);
    expect(value(current, 'demand_wape')).toBe(report.demand.wape);
    expect(value(current, 'onset_within_1h')).toBe(report.onset.model.within_1h);
    for (const row of rows) {
      expect(value(row, 'forecast_days')).toBe(30);
      if (row !== current) expect(value(row, 'duration_rmse')).toBeNull();
    }
    expect(new Set(rows.map(r => value(r, 'forecast_mae'))).size).toBeGreaterThan(1);
    expect(TEST_COLUMNS).toHaveLength(35);
    expect(COLUMNS).toHaveLength(59);
    expect(new Set(COLUMNS.map(c => c.key)).size).toBe(COLUMNS.length);
    expect(sortModels(rows, 'duration_mae', true)[0]).toBe(current);
  });

  it('читает свои оценки для каждой строки, включая правила, и не подменяет нули и null', async () => {
    const models = report.models.map((m, i) => ({
      ...m,
      numeric: {
        duration_mae: i, forecast_mae: i + 1, onset_mae: i + 2, demand_wape: i / 100,
        onset_within_1h: null,
      },
    }));
    const rows = comparisonRows({ ...report, models });
    rows.forEach((m, i) => {
      expect(value(m, 'duration_mae')).toBe(i);
      expect(value(m, 'forecast_mae')).toBe(i + 1);
      expect(value(m, 'onset_mae')).toBe(i + 2);
      expect(value(m, 'demand_wape')).toBe(i / 100);
      expect(value(m, 'onset_within_1h')).toBeNull();
    });
    const {container} = render(<ModelTable report={{...report, models}} selected={report.champion} onSelect={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Все метрики' }));
    expect(container.querySelectorAll('tbody td')).toHaveLength(59 * models.length);
    expect([...container.querySelectorAll('tbody td .mc-value')].every(e => e.textContent?.trim() && e.textContent !== '—')).toBe(true);
    const never = screen.getByRole('button', {name: 'Всегда «хватит»'}).closest('tr')!;
    expect(never.querySelector('[data-col=precision]')).toHaveTextContent('н/о');
    expect(never.querySelector('[data-col=precision]')?.getAttribute('title')).toContain('TP + FP = 0');
    expect(never.querySelector('[data-col=duration_mae]')).not.toHaveTextContent('нет данных');
    const champ = screen.getByText('Рабочая модель').closest('tr')!;
    expect(champ.querySelector('[data-col=onset_within_1h]')).toHaveTextContent('н/о');
    await userEvent.setup().click(screen.getByRole('button',{name: 'MAE · длительность, ч'}));
    expect(container.querySelector('tbody tr [data-col=duration_mae]')).toHaveTextContent('0,00');
  });

  it('сохраняет выбранный столбец, направление и звезду при сворачивании', async () => {
    const user = userEvent.setup();
    const {container} = render(<ModelTable report={report} selected={report.champion} onSelect={vi.fn()} />);
    const star = () => container.querySelector('.mc-star')?.closest('button')?.getAttribute('aria-label');
    const before = star();
    await user.click(screen.getByRole('button', { name: 'Все метрики' }));
    await user.click(screen.getByRole('button', {name: 'MAE · дни 15–30, поз./день'}));
    await user.click(screen.getByRole('button', { name: 'Свернуть' }));
    expect(screen.getByRole('columnheader', {name: 'MAE · дни 15–30, поз./день'})).toHaveAttribute('aria-sort','ascending');
    expect(screen.getByRole('button', { name: 'Все метрики' })).toHaveAttribute('aria-expanded', 'false');
    expect(star()).toBe(before);
  });

  it('показывает новые модели из API и не подменяет отсутствующие измерения', () => {
    const row = {...report.models[0], key: 'extra_trees', name: 'Extra Trees', champion: false};
    render(<ModelTable report={{...report, models: [...report.models, row]}} selected={row.key} onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Extra Trees' })).toBeVisible();
    const {tp, tn, fp, fn} = row.metrics;
    expect(value(row, 'balanced_accuracy')).toBeCloseTo((tp/(tp+fn)+tn/(tn+fp))/2);
    expect(value(row, 'fpr')).toBeCloseTo(fp/(fp+tn));
    expect(value(row, 'inference_ms_per_1000')).toBeNull();
    expect(value({...row, inference_ms_per_1000: 12.5}, 'inference_ms_per_1000')).toBe(12.5);
  });

  it('экспорт не меняет точность значений, экранирует имена и сохраняет пустые ячейки', () => {
    expect(makeCsv([['=1+1', 'A;"B"', 1.234567, -0.5, null]])).toBe('\uFEFF"\'=1+1";"A;""B""";1,234567;-0,5;');
  });
});

describe('Spark', () => {
  it('показывает параметры локального процесса, сортирует без подстрок и сохраняет сверку', async () => {
    const user = userEvent.setup();
    const { container } = render(<SparkPanel eda={eda} report={report} />);
    expect(screen.getByText('Потоки Spark')).toBeVisible();
    expect(screen.queryByText('Ядра executor')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Spark Master' })).toHaveAttribute('href', '/master');
    const first = () => container.querySelector('.spark-summary')! as HTMLElement;
    expect(first()).toHaveTextContent([...report.stages].sort((a, b) => b.seconds - a.seconds)[0].stage);
    await user.click(screen.getByRole('button', { name: 'По порядку' }));
    expect(first()).toHaveTextContent(report.stages[0].stage);
    expect(container.querySelector('.spark-list details')).toBeNull();
    expect(container.querySelector('.spark-detail')).toBeNull();
    await user.click(container.querySelector('.spark-check > summary')!);
    expect(screen.getByText('Метрики совпадают')).toBeVisible();
    expect(container.querySelectorAll('.spark-sql tbody tr')).toHaveLength(report.models.length);
  });

  it('для кластера выводит параметры executor и не подтверждает чужую сверку', () => {
    const cluster = { ...eda.spark.cluster, master: 'spark://master:7077', executor_cores: '6', executor_memory: '8g' };
    render(<SparkPanel eda={{ ...eda, spark: { ...eda.spark, cluster }, check: { ...eda.check!, run_id: 'other' } }}
      report={{ ...report, stages: [] }} />);
    expect(screen.getByText('Память executor')).toBeVisible();
    expect(screen.getByText('8g')).toBeVisible();
    expect(screen.getByText(/нет данных о времени/)).toBeVisible();
    expect(screen.getByText(/Нет результата/)).toBeVisible();
  });

  it('отмечает ошибку, если допуск превышен', () => {
    render(<SparkPanel eda={{ ...eda, check: { ...eda.check!, max_difference: 0.1 } }} report={report} />);
    expect(screen.getByText('Есть расхождения')).toBeVisible();
  });
});

describe('расширенная сверка и согласованность таблиц', () => {
  const check = { ...eda.check!, checked_metrics: TEST_COLUMNS.map(c => c.key),
    relative_tolerance: 1e-10,
    rows: report.models.map(m => ({ model: m.key, ...Object.fromEntries(TEST_COLUMNS.map(c => [c.key, value(m, c.key)])) })),
    max_difference: 0 };
  it('показывает все 35 проверенных Test-метрик, без Validation и ресурсов', async () => {
    const {container} = render(<SparkPanel eda={{ ...eda, check }} report={report} />);
    expect(screen.getByText('Метрики совпадают')).toBeVisible();
    await userEvent.setup().click(container.querySelector('.spark-check > summary')!);
    expect(screen.getByText(/Проверено 35 из 35/)).toBeVisible();
    expect(container.querySelectorAll('.spark-sql thead th')).toHaveLength(36);
    expect(container.querySelectorAll('.spark-sql tbody tr:first-child td')).toHaveLength(35);
    expect(container.querySelector('.spark-sql')).toHaveTextContent('Balanced Accuracy');
    expect(container.querySelector('.spark-sql')).not.toHaveTextContent('Время обучения');
  });
  it('не подтверждает совпадение, если значение отсутствует или изменено', () => {
    const rows = check.rows.map((r, i) => i === 0 ? { ...r, fp: 123456 } : r);
    render(<SparkPanel eda={{ ...eda, check: { ...check, rows } }} report={report}/>);
    expect(screen.getByText('Есть расхождения')).toBeVisible();
  });
  it('пересчитывает дельту по фактической цене baseline, не по устаревшему cost_delta', () => {
    const row = {...report.models[0], cost_delta: 0.99};
    const base = report.models.find(m => m.key === 'never')!;
    expect(relativeCost(row, report.models)).toBeCloseTo(row.metrics.cost_per_1000 / base.metrics.cost_per_1000 - 1);
    expect(relativeCost(row, [row])).toBeNull();
    expect(relativeCost(base, report.models)).toBe(0);
  });
  it('показывает действительное время аналитики в журнале, старый отчёт отмечает как неполный', () => {
    const { rerender } = render(<SparkPanel eda={eda} report={report}/>);
    expect(screen.getByText('Учтено этапами')).toBeVisible();
    const stage = {stage: 'Операционная аналитика', kind: 'ml' as const, expression: '30 горизонтов',
      inputs: 'прогноз', output: 'аналитика', rows: 14400, seconds: 1055};
    rerender(<SparkPanel eda={eda} report={{...report, stages: [...report.stages, stage]}} />);
    expect(screen.getByText('Сумма этапов')).toBeVisible();
    expect(screen.getAllByText('Операционная аналитика')[0]).toBeVisible();
  });
});
