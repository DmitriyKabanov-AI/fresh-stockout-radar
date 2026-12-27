import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Report } from '../src/api/types';
import { ModelPicker } from '../src/features/monitoring/ModelPicker';
import { ModelTable } from '../src/features/monitoring/ModelTable';
import { activeModel, distribution, familyOf, leaders, splitParts } from '../src/features/monitoring/selection';
import raw from '../src/mocks/fixtures/report.json';

const report = raw as unknown as Report;
const cat = report.models.find(m=>m.key==='catboost')!;
const linear = report.models.find(m=>m.key==='logreg')!;
const boost = report.models.find(m=>m.key==='lightgbm')!;

it('считает прогнозные классы по матрице ошибок, включая крайние значения и округление', () => {
  const metrics = { ...cat.metrics, tp: 1, fp: 2, tn: 4, fn: 1 };
  expect(distribution(metrics)).toEqual({ positive: 3, negative: 5, total: 8, perThousand: 375 });
  expect(distribution({ ...metrics, fp: 0, fn: 0, tn: 2 })?.perThousand).toBe(333);
  expect(distribution({ ...metrics, tp: 0, fp: 0 })?.perThousand).toBe(0);
  expect(distribution({ ...metrics, tn: 0, fn: 0 })?.perThousand).toBe(1000);
  expect(distribution({ ...metrics, tp: 0, fp: 0, tn: 0, fn: 0 })).toBeNull();
});

it('учитывает калибровку и использованную часть выборки, а не все доступные строки', () => {
  const splits = { ...report.splits, train: { ...report.splits.train, rows: 1 } };
  const parts = splitParts(splits);
  expect(parts.map((p) => p.key)).toEqual(['train', 'calibration', 'test']);
  expect(parts[0].share).toBeCloseTo(
    1 / (1 + splits.test.rows + splits.calibration.rows),
    10,
  );
  expect(parts.reduce((v, p) => v + p.share, 0)).toBeCloseTo(1, 10);
});

it('отмечает все точные минимумы на тесте, не путая их с валидацией или правилом', () => {
  const cost = (i: number, x: number) => ({
    ...report.models[i],
    metrics: { ...report.models[i].metrics, cost_per_1000: x },
  });
  const models = [cost(report.models.indexOf(cat), 0.12341), cost(report.models.indexOf(linear), 0.1234), cost(report.models.indexOf(boost), 0.1234), cost(5, 0.01)];
  expect([...leaders(models)]).toEqual([linear.key, boost.key]);
  const changed = { ...report, models };
  const { container } = render(
    <>
      <ModelPicker report={changed} active={models[0]} onSelect={vi.fn()} />
      <ModelTable report={changed} selected={cat.key} onSelect={vi.fn()} />
    </>,
  );
  expect(container.querySelectorAll('.mc-table .mc-star')).toHaveLength(2);
  expect(container.querySelector('.mc-btn[aria-pressed=true] .mc-star')).toBeNull();
  expect(container.querySelectorAll('.family .winner')).toHaveLength(2);
});

it('сохраняет четыре семейства для старого расчёта без леса, неизвестную модель не записывает в бустинг', () => {
  const models = report.models.filter((m) => m.key !== 'random_forest');
  render(<ModelPicker active={cat} report={{ ...report, models }} onSelect={vi.fn()} />);
  const group = within(screen.getByRole('group', { name: 'Семейство моделей' }));
  expect(group.getAllByRole('button')).toHaveLength(4);
  expect(group.getByRole('button', { name: 'Деревья' })).toBeDisabled();
  expect(familyOf({ ...cat, key: 'other_model' })).toBe('Другие');
});

it('по умолчанию открывает Test-лидера в holdout, сохраняет выбор в одном run и сбрасывает его в новом', () => {
  const best = { ...report.models.find(m => m.key === 'random_forest')!,
    metrics: { ...cat.metrics, cost_per_1000: 260.88 } };
  const working = { ...cat, metrics: { ...cat.metrics, cost_per_1000: 261.29 } };
  const run = { ...report, champion: working.key, models: [working, best] };
  expect(run.holdout).toBeDefined();
  expect(activeModel(run).key).toBe(best.key);
  const {container} = render(<>
    <ModelPicker report={run} active={activeModel(run)} onSelect={vi.fn()} />
    <ModelTable report={run} selected={activeModel(run).key} onSelect={vi.fn()} />
  </>);
  expect(container.querySelector('.family button[aria-pressed=true]')).toHaveTextContent('Деревья');
  expect(container.querySelector('.family button[aria-pressed=true] .winner')).not.toBeNull();
  expect(container.querySelector('.learner button[aria-pressed=true] .winner')).not.toBeNull();
  expect(container.querySelector('.mc-btn[aria-pressed=true] .mc-star')).not.toBeNull();
  expect(activeModel(run, {runId: run.run_id, key: working.key}).key).toBe(working.key);
  expect(activeModel({...run, run_id: 'next'}, {runId: run.run_id, key: working.key}).key).toBe(best.key);
});
