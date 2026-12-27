import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Report } from '../src/api/types';
import { ModelPicker } from '../src/features/monitoring/ModelPicker';
import { HoldoutPanel } from '../src/features/monitoring/HoldoutPanel';
import { activeModel, splitParts } from '../src/features/monitoring/selection';
import { reportDates } from '../src/lib/reportDates';
import raw from '../src/mocks/fixtures/report.json';

const old = raw as unknown as Report;
const [first, second] = old.models.filter(m => m.kind === 'model');
const working = { ...first, champion: true, metrics: { ...first.metrics, cost_per_1000: 12 },
  forecast_metrics: { ...first.metrics, cost_per_1000: 2, accuracy: 0.923 } };
const leader = { ...second, champion: false, metrics: { ...second.metrics, cost_per_1000: 10 },
  forecast_metrics: { ...second.metrics, cost_per_1000: 15, accuracy: 0.851 } };
const splits = {
  train: { ...old.splits.train, start: '2023-06-05', end: '2025-01-22', rows: 400000 },
  calibration: { ...old.splits.calibration, start: '2025-01-23', end: '2025-04-06', rows: 50000 },
  test: { ...old.splits.test, start: '2025-04-07', end: '2025-06-20', rows: 50000 },
};
const holdout = { ...old.holdout!, first: '2025-06-21', last: '2025-07-20', origin: splits.test.end,
  evaluation_through: '2025-07-20', planned: 300512, evaluated: 300000, daily_by_model: {},
  refit: { champion: working.key, train: splits.train, calibration: splits.calibration } };
const run = { ...old, splits, holdout, champion: working.key, models: [working, leader] };

it('отделяет 80/10/10 от последнего месяца и выбирает лидера ML Test', () => {
  expect(splitParts(run.splits).map(p => p.share)).toEqual([0.8, 0.1, 0.1]);
  expect(reportDates(run)).toMatchObject({cutoff: '2025-06-20', forecastStart: '2025-06-21',
    forecastEnd: '2025-07-20', maxDays: 30});
  expect(activeModel(run).key).toBe(leader.key);
  const {container} = render(<ModelPicker active={activeModel(run)} report={run} onSelect={vi.fn()} />);
  expect(screen.getByRole('img', {name: /Train 80,0%.*Calibration 10,0%.*Test 10,0%/})).toBeInTheDocument();
  expect(container.querySelector('.learner button[aria-pressed=true] .winner')).not.toBeNull();
  expect(screen.queryByText(/Test — последние 30 дней/)).not.toBeInTheDocument();
});

it('показывает месячную точность выбранной модели и отличает повторное обучение', () => {
  const {rerender} = render(<HoldoutPanel holdout={holdout} active={working} />);
  expect(screen.getByText(/после повторного обучения/)).toBeInTheDocument();
  expect(screen.getByText('Accuracy · 92,3%')).toBeInTheDocument();
  expect(screen.getByText('21.06 – 20.07')).toBeInTheDocument();
  rerender(<HoldoutPanel holdout={holdout} active={leader} />);
  expect(screen.getByText(/исходная модель/)).toBeInTheDocument();
  expect(screen.getByText('Accuracy · 85,1%')).toBeInTheDocument();
});
