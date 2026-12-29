
import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import type { Eda, Report } from '../src/api/types';
import Models from '../src/pages/Models';
import { ReportContext } from '../src/app/ReportContext';
import { ModelPicker } from '../src/features/monitoring/ModelPicker';
import { HoldoutPanel } from '../src/features/monitoring/HoldoutPanel';
import { activeModel, splitParts } from '../src/features/monitoring/selection';
import { reportDates } from '../src/lib/reportDates';
import raw from '../src/mocks/fixtures/report.json';
import analysis from '../src/mocks/fixtures/eda.json';

vi.mock('../src/api/client', () => ({
  useEda: () => ({ data: analysis as unknown as Eda }),
  useLinks: () => ({ data: {} }),
}));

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
  expect(screen.getByRole('group', {name: /Train 80,0%.*Calibration 10,0%.*Test 10,0%/})).toBeInTheDocument();
  expect(container.querySelector('.learner button[aria-pressed=true] .winner')).not.toBeNull();
  expect(container.querySelectorAll('.model-picker .timeline > div')).toHaveLength(3);
  expect(screen.queryByText(/Test — последние 30 дней/)).not.toBeInTheDocument();
});

it('показывает месячную точность выбранной модели и отличает повторное обучение', async () => {
  const user = userEvent.setup();
  render(<HoldoutPanel holdout={holdout} models={run.models} championKey={working.key} />);
  const selector = screen.getByRole('combobox', { name: 'Модель закрытого месяца' });
  expect(selector).toHaveValue(working.key);
  expect(screen.getByText(/после повторного обучения/)).toBeInTheDocument();
  expect(screen.getByText('Accuracy · 92,3%')).toBeInTheDocument();
  expect(screen.getByText('21.06 – 20.07')).toBeInTheDocument();
  expect(screen.queryByRole('button', {name: 'CSV закрытого месяца'})).not.toBeInTheDocument();
  await user.selectOptions(selector, leader.key);
  expect(screen.getByText(/исходная модель/)).toBeInTheDocument();
  expect(screen.getByText('Accuracy · 85,1%')).toBeInTheDocument();
});

it('на странице моделей выбор закрытого месяца не связан с ML Test; шкала выборок не дублируется', async () => {
  const user = userEvent.setup();
  const day = { ...old.holdout!.daily_by_model[first.key][0], date: holdout.first };
  const fullRun: Report = { ...run, source: 'real', dataset: 'Dingdong-Inc/FreshRetailNet-LT', holdout: { ...holdout, daily_by_model: {
    [working.key]: [{ ...day, matched_expected: 42.5 }],
    [leader.key]: [{ ...day, matched_expected: 99.5 }],
  }}};
  const {container} = render(<ReportContext.Provider value={fullRun}><Models /></ReportContext.Provider>);
  const panel = within(screen.getByRole('region', {name: 'Закрытый месяц · прогноз и факт'}));
  const selectModel = panel.getByRole('combobox', {name: 'Модель закрытого месяца'});
  const modelTable = within(screen.getByRole('table', {name: 'Сравнение всех моделей'}));
  expect(selectModel).toHaveValue(working.key);
  expect(modelTable.getByRole('button', {name: leader.name})).toHaveAttribute('aria-pressed', 'true');
  expect(panel.getByText('42,5')).toBeInTheDocument();
  await user.click(modelTable.getByRole('button', {name: working.name}));
  expect(selectModel).toHaveValue(working.key);
  expect(panel.getByText('42,5')).toBeInTheDocument();
  await user.selectOptions(selectModel, leader.key);
  expect(panel.getByText('99,5')).toBeInTheDocument();
  expect(panel.getByText('Accuracy · 85,1%')).toBeInTheDocument();
  expect(modelTable.getByRole('button', {name: working.name})).toHaveAttribute('aria-pressed', 'true');
  expect(container.querySelectorAll('.split-legend')).toHaveLength(1);
  expect(container.querySelectorAll('.split-bar')).toHaveLength(0);
  expect(container.querySelectorAll('.model-picker .timeline')).toHaveLength(1);
  const closedMonth = screen.getByRole('region', {name: 'Закрытый месяц · прогноз и факт'});
  const datasetStats = screen.getByText('Дневных строк').closest('dl.stats');
  expect(closedMonth.nextElementSibling).toBe(datasetStats);
  expect(container.querySelectorAll('dl.stats')).toHaveLength(1);
  const ranking = screen.getByRole('region', {name: 'Ранжирование и калибровка'});
  const diagnostics = screen.getByRole('region', {name: 'Диагностика модели'});
  const forecastQuality = screen.getByRole('region', {name: 'Качество прогнозирования'});
  expect(ranking.nextElementSibling).toBe(diagnostics);
  expect(diagnostics.nextElementSibling).toBe(forecastQuality);
  expect(forecastQuality.nextElementSibling).toBe(screen.getByRole('region', {name: 'Цена ошибки и порог'}));
  const importance = screen.getByRole('region', {name: 'Что влияет на прогноз'});
  const histogram = screen.getByRole('region', {name: 'Длина рядов в днях'});
  expect(importance.nextElementSibling).toBe(histogram);
  expect(screen.getAllByRole('region', {name: 'Длина рядов в днях'})).toHaveLength(1);
  for (const title of [
    'Выборки по времени', 'Скользящая проверка', 'Сдвиг данных', 'Качество по городам',
    'Расчёт горизонтов 1–30 дней', 'Проверка исходных данных',
  ]) {
    expect(screen.queryByRole('heading', {name: title})).not.toBeInTheDocument();
  }
  const deficit = within(screen.getByRole('region', {name: 'Час начала и длительность дефицита'}));
  expect(deficit.getByRole('heading', {name: 'Как определяется дефицит'})).toBeInTheDocument();
  expect(deficit.getByText('Дни с дефицитом за цикл')).toBeInTheDocument();
  expect(deficit.getByText('Ошибка спроса, WAPE')).toBeInTheDocument();
  expect(screen.queryByRole('region', {name: 'Как определяется дефицит'})).not.toBeInTheDocument();
  const datasetLink = screen.getAllByRole('link', {name: 'FreshRetailNet-LT'});
  expect(datasetLink).toHaveLength(1);
  expect(datasetLink[0]).toHaveAttribute('href', 'https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-LT');
  expect(datasetLink[0].closest('.pill-row')).not.toBeNull();
  const dataHeader = screen.getByRole('heading', {name: 'Данные обучения и расчёт'}).closest('header')!;
  expect(dataHeader.querySelector('.page-subtitle')).toBeNull();
  expect(screen.queryByRole('link', {name: 'Этапы Spark'})).not.toBeInTheDocument();
  expect(screen.getByRole('heading', {name: 'Spark · Как это считалось'})).toBeInTheDocument();
});

