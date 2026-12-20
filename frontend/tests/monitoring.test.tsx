import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Eda, Report } from '../src/api/types';
import { ModelTable } from '../src/features/monitoring/ModelTable';
import { COLUMNS, sortModels, visibleColumns } from '../src/features/monitoring/modelMetrics';
import { makeCsv } from '../src/features/monitoring/ReportTools';
import { SparkPanel } from '../src/features/monitoring/SparkPanel';
import raw from '../src/mocks/fixtures/report.json';
import analysis from '../src/mocks/fixtures/eda.json';

vi.mock('../src/api/client', () => ({ useLinks: () => ({ data: { spark: '/master' } }) }));

const report = raw as unknown as Report;
const eda = analysis as unknown as Eda;

describe('Сравнение моделей', () => {
  it('краткая таблица сохраняет выбранную метрику при изменении ширины', () => {
    for (const width of [320, 650, 800, 1100, 1300]) {
      for (const c of COLUMNS) {
        const keys = visibleColumns(width, false, c.key).map(col => col.key);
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

  it('открывает 18 метрик, меняет порядок и позволяет выбрать строку', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<ModelTable report={report} selected={report.champion} onSelect={onSelect} />);
    await user.click(screen.getByRole('button', { name: 'Все 18' }));
    expect(screen.getAllByRole('columnheader')).toHaveLength(19);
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

  it('экспорт не меняет точность значений, экранирует имена и сохраняет пустые ячейки', () => {
    expect(makeCsv([['=1+1', 'A;"B"', 1.234567, -0.5, null]])).toBe('\uFEFF"\'=1+1";"A;""B""";1,234567;-0,5;');
  });
});

describe('Spark', () => {
  it('показывает параметры локального процесса, сортирует и раскрывает пояснения', async () => {
    const user = userEvent.setup();
    const { container } = render(<SparkPanel eda={eda} report={report} />);
    expect(screen.getByText('Потоки Spark')).toBeVisible();
    expect(screen.queryByText('Ядра executor')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Spark Master' })).toHaveAttribute('href', '/master');
    const first = () => container.querySelector('.spark-summary')! as HTMLElement;
    expect(first()).toHaveTextContent([...report.stages].sort((a, b) => b.seconds - a.seconds)[0].stage);
    await user.click(screen.getByRole('button', { name: 'По порядку' }));
    expect(first()).toHaveTextContent(report.stages[0].stage);
    await user.click(first());
    expect(screen.getByText(report.stages[0].expression)).toBeVisible();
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
