import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { handle } from '../src/mocks/handlers';

const requests: string[] = [];
function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/config.json') return json({});
      requests.push(url);
      const { pathname, searchParams } = new URL(url, 'http://x');
      const params = Object.fromEntries(
        [...searchParams].map(([k, v]) => [
          k,
          v === 'true' ? true : v === 'false' ? false : isNaN(Number(v)) ? v : Number(v),
        ]),
      );
      return json(await handle(pathname.replace('/api', ''), params));
    }),
  );
});

it('ползунок времени меняет заголовок и список', async () => {
  open('/');
  const slider = await screen.findByRole('slider', { name: 'Время' });
  fireEvent.change(slider, { target: { value: '17' } });
  expect(await screen.findByRole('heading', { level: 1, name: /К 23:00/ })).toBeInTheDocument();
  await waitFor(() => expect(requests.some((u) => u.includes('before_slot=17'))).toBe(true));
});

it('очередь: фильтр, обратная сортировка и карточка', async () => {
  const user = userEvent.setup();
  open('/risks');
  await user.selectOptions(await screen.findByLabelText('Город'), '1');
  await waitFor(() => expect(requests.some((u) => u.includes('city=1'))).toBe(true));
  await user.click(await screen.findByRole('button', { name: 'Риск' }));
  await user.click(screen.getByRole('button', { name: 'Риск' }));
  await waitFor(() =>
    expect(requests.some((u) => u.includes('sort=probability') && u.includes('descending=false'))).toBe(true),
  );
  await waitFor(() => expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'false'));
  await user.click((await screen.findAllByRole('button', { name: /^Магазин \d+, товар/ }))[0]);
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Почему такой риск')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('переходит между разделами', async () => {
  const user = userEvent.setup();
  open('/');
  for (const name of ['Очередь', 'Модели', 'Сегодня']) {
    await user.click(await screen.findByRole('link', { name }));
    await waitFor(() => expect(screen.getByRole('link', { name })).toHaveAttribute('aria-current', 'page'));
  }
});

it('выбор модели переключает графики', async () => {
  const user = userEvent.setup();
  open('/models');
  const button = within(await screen.findByRole('table', { name: 'Сравнение всех моделей' })).getByRole(
    'button',
    { name: /XGBoost/ },
  );
  await user.click(button);
  expect(button).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText(/XGBoost: ROC-AUC/)).toBeInTheDocument();
});

it.each([
  ['/stores', 'Магазины'],
  ['/products', 'Товары'],
  ['/data', 'Данные и расчёт'],
])('страница %s открывается', async (path, title) => {
  open(path);
  expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
});

it('без расчёта показывает шаги и команду запуска', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/report')
        ? json({ detail: 'Расчёта ещё нет.' }, 503)
        : json(
            url.endsWith('/status') ? { downloaded: true, prepared: false, reported: false, job: null } : {},
          ),
    ),
  );
  open('/');
  expect(await screen.findByText('Осталось запустить расчёт')).toBeInTheDocument();
  expect(screen.getByText(/scripts.cli all/)).toBeInTheDocument();
  expect(await screen.findByLabelText('готово')).toBeInTheDocument();
});

it('для правила без кривой открывается матрица ошибок и можно вернуться к модели', async () => {
  const user = userEvent.setup();
  open('/models');
  await user.click(await screen.findByRole('button', { name: 'Всегда «хватит»' }));
  expect(screen.getByRole('heading', { name: 'Матрица ошибок' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Random Forest' }));
  expect(screen.getByText(/Random Forest: ROC-AUC/)).toBeInTheDocument();
});

it('переключатели, сравнение и распределение используют одну модель', async () => {
  const user = userEvent.setup();
  open('/models');
  const families = within(await screen.findByRole('group', { name: 'Семейство моделей' }));
  const members = within(screen.getByRole('group', { name: 'Модель и время обучения' }));
  const table = within(screen.getByRole('table', { name: 'Сравнение всех моделей' }));
  expect(screen.getByRole('img', { name: /Train .*Calibration .*Validation .*Test/ })).toBeVisible();
  await user.click(families.getByRole('button', { name: 'Деревья' }));
  expect(members.getByRole('button', { name: /Random Forest/ })).toHaveAttribute('aria-pressed', 'true');
  await user.click(families.getByRole('button', { name: /Бустинг/ }));
  await user.click(members.getByRole('button', { name: /LightGBM/ }));
  expect(table.getByRole('button', { name: 'LightGBM' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(table.getByRole('button', { name: 'Всегда «хватит»' }));
  expect(families.getByRole('button', { name: 'Baseline' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText(/Дефицит 0,0% · 0 на 1000/)).toBeVisible();
  await user.click(members.getByRole('button', { name: 'Всегда «закончится»' }));
  expect(screen.getByText(/В наличии 0,0% · 0 на 1000/)).toBeVisible();
  await user.click(families.getByRole('button', { name: 'Линейные' }));
  expect(screen.getByText(/Логистическая регрессия: ROC-AUC/)).toBeVisible();
});

it('очередь принимает нулевой час из обзора и сохраняет его до сброса', async () => {
  const user = userEvent.setup();
  open('/risks?alerts=1&before_slot=0');
  expect(await screen.findByLabelText('Начало дефицита')).toHaveValue('0');
  await waitFor(() =>
    expect(requests.some((req) => req.includes('before_slot=0') && req.includes('alerts_only=true'))).toBe(
      true,
    ),
  );
  await user.click(screen.getByRole('button', { name: 'Сбросить' }));
  expect(screen.getByLabelText('Начало дефицита')).toHaveValue('');
});

it('меняет фильтр по категории с графика и открывает товар из рейтинга', async () => {
  const user = userEvent.setup();
  open('/products');
  const bars = within(await screen.findByRole('group', { name: 'Дефицит по категориям' }));
  await user.click(bars.getByRole('button', { name: /Категория 0/ }));
  expect(screen.getByLabelText('Категория')).toHaveValue('0');
  const rank = within(await screen.findByRole('table', { name: 'Рейтинг · Товар' }));
  const first = rank.getAllByRole('link')[0];
  const id = first.textContent!.match(/\d+/)![0];
  await user.type(screen.getByLabelText('Поиск по ID'), id);
  expect(rank.getAllByRole('link')).toHaveLength(1);
  await user.click(rank.getAllByRole('link')[0]);
  expect(await screen.findByLabelText('Товар, ID')).toHaveValue(id);
});
