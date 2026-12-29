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
      if(pathname==='/api/predictions.csv'){
        const {riskHeaders}=await import('../src/features/risks/riskExcel');
        const {slotTime}=await import('../src/lib/format');
        const page=await handle('/predictions',{...params,limit:Infinity,offset:0}) as import('../src/api/types').PredictionPage;
        const rows=page.rows.map(r=>[r.target_date,r.city_id,r.store_id,r.product_id,r.oos_today,r.probability,slotTime(r.onset_slot),r.expected_hours,r.lost_demand,r.demand_forecast]);
        return new Response([riskHeaders,...rows].map(r=>r.join(';')).join('\n'));
      }
      return json(await handle(pathname.replace('/api', ''), params));
    }),
  );
});

it('почасовой график, кольцо и категории синхронны; сегменты интерактивны', async () => {
  const user = userEvent.setup();
  open('/analytics');
  const avail = await screen.findByRole('region',{name:'Наличие на полках'});
  await user.click(within(avail).getByRole('button',{name:'Выбранный день'}));
  const slider = within(avail).getByRole('slider', { name: 'Время' });
  const data = await handle('/analytics',{horizon:7}) as import('../src/api/types').AnalyticsSnapshot;
  const { number, percent } = await import('../src/lib/format');
  const counts = (slot:number) => data.dashboard.categories.reduce((a,c)=>a.map((v,i)=>v+c.forecast[slot][i]),[0,0,0,0]);
  const legend = () => [...avail.querySelectorAll('.av-legend-row b')].map(e=>e.textContent);
  const center = () => avail.querySelector('.av-center')!;
  expect(legend()).toEqual(counts(21).slice(0,3).map(v=>number(v)));
  fireEvent.change(slider, { target: { value: '5' } });
  expect(slider).toHaveAttribute('aria-valuetext',expect.stringContaining('05:00'));
  expect(legend()).toEqual(counts(5).slice(0,3).map(v=>number(v)));
  expect(legend()[2]).toBe(number(data.day_curve[5].pairs));
  expect(avail.querySelector('.aw-hour-ok-val')).toHaveTextContent(legend()[0]!);
  expect(slider).toHaveAttribute('aria-valuetext',expect.stringContaining('наличия '+legend()[0]+' позиций'));
  const out=within(avail).getByRole('button',{name:/Нет в наличии/});
  await user.hover(out);
  expect(center().querySelector('b')).toHaveTextContent(percent(counts(5)[2]/data.summary.pairs,1));
  expect(avail.querySelector('[data-segment="2"]')).toHaveAttribute('data-active','true');
  await user.click(out);
  await user.unhover(out);
  expect(out).toHaveAttribute('aria-pressed','true');
  fireEvent.blur(out);
  expect(center()).toHaveTextContent('нет в наличии');
  await user.click(within(avail).getByRole('button',{name:/В наличии/}));
  expect(center()).toHaveTextContent('в наличии');
  fireEvent.change(slider, { target: { value: '14' } });
  expect(legend()).toEqual(counts(14).slice(0,3).map(v=>number(v)));
  expect(within(avail).queryByRole('group',{name:'Режим наличия'})).not.toBeInTheDocument();
  expect(within(avail).queryByRole('link',{name:/Предупреждения к/})).not.toBeInTheDocument();
});

it('поставки меняют сценарий и кольцо только с часа прибытия; базовый прогноз и факт неизменны', async () => {
  const user=userEvent.setup();
  open('/analytics');
  const avail=await screen.findByRole('region',{name:'Наличие на полках'});
  await user.click(within(avail).getByRole('button',{name:'Выбранный день'}));
  fireEvent.change(within(avail).getByRole('slider',{name:'Дней до прогноза'}),{target:{value:'1'}});
  await screen.findByRole('heading',{name:'Факт и прогноз на 22 мая 2025'});
  const slider=within(avail).getByRole('slider',{name:'Время'});
  const sw=within(avail).getByRole('switch',{name:'Учитывать поставку в 06:00'});
  const {number}=await import('../src/lib/format');
  const data=await handle('/analytics',{horizon:1}) as import('../src/api/types').AnalyticsSnapshot;
  const out=()=>avail.querySelectorAll('.av-legend-row b')[2].textContent;
  const available=()=>avail.querySelectorAll('.av-legend-row b')[0].textContent;
  const availableBase=(slot:number)=>number(data.dashboard.categories.reduce((n,c)=>n+c.forecast[slot][0],0));
  const base=()=>avail.querySelector('.aw-hour-bad-val')!.textContent;
  const actual=document.querySelector('.analytics-kpis')!.textContent;
  expect(sw).toHaveAttribute('aria-checked','false');
  fireEvent.change(within(avail).getByRole('spinbutton',{name:'Объём поставки в 06:00'}),{target:{value:'20'}});
  expect(within(avail).getAllByRole('switch').map(el=>el.getAttribute('aria-label'))).toEqual(['00:00','06:00','12:00','18:00'].map(h=>'Учитывать поставку в '+h));
  expect(avail.querySelector('.aw-distribution .aw-supplies')).toBeInTheDocument();
  expect(avail.querySelector('.aw-supplies .lucide-truck')).toBeNull();
  fireEvent.change(slider,{target:{value:'6'}});
  await user.click(sw);
  expect(sw).toHaveAttribute('aria-checked','true');
  const covered=Math.min(data.day_curve[6].pairs,20);
  expect(out()).toBe(number(Math.max(0,data.day_curve[6].pairs-covered)));
  fireEvent.change(slider,{target:{value:'15'}});
  expect(avail.querySelector('.aw-night-zone, .aw-night-note')).toBeNull();
  expect(base()).toBe(availableBase(15));
  expect(out()).toBe(number(Math.max(0,data.day_curve[15].pairs-20)));
  expect(avail.querySelector('.aw-hour-ok-val')).toHaveTextContent(available()!);
  fireEvent.change(within(avail).getByRole('spinbutton',{name:'Объём поставки в 06:00'}),{target:{value:'40'}});
  expect(out()).toBe(number(Math.max(0,data.day_curve[15].pairs-40)));
  expect(avail.querySelector('.aw-hour-supply-val')).toHaveTextContent(number(Math.round(data.day_curve[15].pairs)-Math.round(Math.max(0,data.day_curve[15].pairs-40))));
  expect(avail.querySelector('.aw-hour-ok-val')).toHaveTextContent(available()!);
  expect(avail.querySelector('.aw-hour-reserve')).toHaveTextContent('пополнение 40');

  expect(document.querySelector('.analytics-kpis')!.textContent).toBe(actual);
  await user.click(sw);
  expect(available()).toBe(base());
  expect(slider).toHaveAttribute('max','23');
  const {extendForecastCycle,scenarioCurve}=await import('../src/features/analytics/supplyScenario');
  const nightCurve=scenarioCurve(extendForecastCycle(data.dashboard.categories,data.dashboard.recovery),24);
  expect(data.day_curve).toHaveLength(24);
  expect(nightCurve[23]).toBeGreaterThan(nightCurve[15]);
  expect(number(nightCurve[23])).toBe(number(data.day_curve[23].pairs));
  const midnight=within(avail).getByRole('switch',{name:'Учитывать поставку в 00:00'});
  expect(avail.querySelector('.aw-day-plot')).toHaveAttribute('data-points','24');
  expect([...avail.querySelectorAll('.aw-supply-plot .tick')].map(e=>e.textContent)).toEqual(['00:00','03:00','06:00','09:00','12:00','15:00','18:00','21:00','23:00']);
  expect([...avail.querySelectorAll('.aw-month-hour-ticks span')].map(e=>e.textContent)).toEqual(['00:00','06:00','12:00','18:00','23:00']);
  fireEvent.change(within(avail).getByRole('spinbutton',{name:'Объём поставки в 00:00'}),{target:{value:'20'}});
  await user.click(midnight);
  fireEvent.change(slider,{target:{value:'0'}});
  expect(base()).toBe(availableBase(0));
  expect(out()).toBe(number(Math.max(0,nightCurve[0]-20)));
  expect(slider).toHaveAttribute('aria-valuetext',expect.stringContaining('00:00'));
  fireEvent.change(slider,{target:{value:'23'}});
  expect(slider).toHaveAttribute('aria-valuetext',expect.stringContaining('23:00'));
  expect(slider.getAttribute('aria-valuetext')).not.toContain('+1');
  expect(avail.querySelector('.aw-night-zone, .aw-night-note')).toBeNull();
  expect(out()).toBe(number(Math.max(0,nightCurve[23]-20)));
  expect(avail.querySelector('.av-definition, .aw-recovery-fact')).toBeNull();
  expect(avail.querySelector('.sh-loss-values')).toBeInTheDocument();
  await user.click(midnight);
  fireEvent.change(slider,{target:{value:'15'}});
  const shares=[...avail.querySelectorAll('.av-cat-name strong')].map(e=>Number(e.textContent!.replace('%','').replace(',','.')));
  expect(shares).toEqual([...shares].sort((a,b)=>b-a));
  expect(document.querySelector('.radar-brand-logo svg')).toBeInTheDocument();
});

it('пополнение переносится на следующий день и одинаково отображается в двух режимах', async () => {
  const user = userEvent.setup();
  open('/analytics');
  const avail = await screen.findByRole('region',{name:'Наличие на полках'});
  const panel = within(avail).getByRole('region',{name:'Наличие по часам'});
  await waitFor(()=>expect(panel.querySelector('.aw-month-plot')).toHaveAttribute('data-points','720'));
  const period = within(panel).getByRole('slider',{name:'Час периода'});
  fireEvent.change(period,{target:{value:'23'}});
  await screen.findByRole('heading',{name:'Факт и прогноз на 22 мая 2025'});
  fireEvent.change(within(avail).getByRole('spinbutton',{name:'Объём поставки в 18:00'}),{target:{value:'300'}});
  await user.click(within(avail).getByRole('switch',{name:'Учитывать поставку в 18:00'}));
  const path = panel.querySelector('[data-series="scenario"]')?.getAttribute('d');
  fireEvent.change(period,{target:{value:'24'}});
  await screen.findByRole('heading',{name:'Факт и прогноз на 23 мая 2025'});
  const base = panel.querySelector('.aw-hour-bad-val')!.textContent;
  const adjusted = panel.querySelector('.aw-hour-ok-val')!.textContent;
  const numeric = (value:string|null)=>Number(value?.replace(/\s/g,''));
  expect(numeric(adjusted)).toBeGreaterThan(numeric(base));
  expect(panel.querySelector('.aw-hour-reserve')).toHaveTextContent('пополнение 0');
  expect(panel.querySelector('.aw-hour-reserve')).toHaveTextContent('перенос 300');
  expect(avail.querySelectorAll('.av-legend-row b')[0]).toHaveTextContent(adjusted!);
  expect(panel.querySelector('[data-series="scenario"]')?.getAttribute('d')).toEqual(path);
  await user.click(within(panel).getByRole('button',{name:'Выбранный день'}));
  expect(within(panel).getByRole('slider',{name:'Время'})).toHaveValue('0');
  expect(panel.querySelector('.aw-hour-ok-val')).toHaveTextContent(adjusted!);
  await user.click(within(avail).getByRole('switch',{name:'Учитывать поставку в 18:00'}));
  expect(panel.querySelector('.aw-hour-ok-val')).toHaveTextContent(base!);
  const shares=[...avail.querySelectorAll('.av-cat-name strong')].map(e=>Number(e.textContent!.replace('%','').replace(',','.')));
  expect(shares).toEqual([...shares].sort((a,b)=>b-a));
});

it('масштабы графика: весь месяц и часы выбранного дня синхронизированы с горизонтом', async () => {
  const user=userEvent.setup();
  open('/analytics');
  const avail=await screen.findByRole('region',{name:'Наличие на полках'});
  const panel=within(avail).getByRole('region',{name:'Наличие по часам'});
  const controls=within(panel);
  const horizon=within(avail).getByRole('slider',{name:'Дней до прогноза'});
  const whole=controls.getByRole('button',{name:'Весь период'});
  const day=controls.getByRole('button',{name:'Выбранный день'});
  await waitFor(()=>expect(panel.querySelector('.aw-month-plot')).toHaveAttribute('data-points','720'));
  expect(whole).toHaveAttribute('aria-pressed','true');
  const lossControls=within(controls.getByRole('group',{name:'Сценарии потерь продаж'}));
  const graphControls=within(controls.getByRole('group',{name:'Линии графика'}));
  const lossBase=lossControls.getByRole('button',{name:/Без поставок/});
  const lossAdjusted=lossControls.getByRole('button',{name:/С поставками/});
  const graphBase=graphControls.getByRole('button',{name:/Без поставок/});
  expect(lossBase).toHaveAttribute('aria-pressed','true');
  await user.click(lossBase);
  expect(graphBase).toHaveAttribute('aria-pressed','false');
  expect(lossBase).toHaveAttribute('aria-pressed','false');
  expect(panel.querySelector('[data-series="baseline"]')).toBeNull();
  await user.click(lossAdjusted);
  expect(lossBase).toHaveAttribute('aria-pressed','true');
  expect(lossAdjusted).toHaveAttribute('aria-pressed','false');
  expect(panel.querySelector('[data-series="scenario"]')).toBeNull();
  await user.click(graphControls.getByRole('button',{name:/С поставками/}));
  expect(lossAdjusted).toHaveAttribute('aria-pressed','true');
  const period=controls.getByRole('slider',{name:'Час периода'});
  expect(period).toHaveAttribute('max','719');
  expect(period).toHaveValue('165'); // день 7, 21:00
  const path=()=>panel.querySelector('[data-series="baseline"]')?.getAttribute('d');
  const monthPath=path();
  fireEvent.change(period,{target:{value:'719'}});
  expect(horizon).toHaveValue('30');
  expect(period).toHaveAttribute('aria-valuetext',expect.stringContaining('23:00'));
  expect(controls.getByRole('button',{name:'На час позже'})).toBeDisabled();
  expect(panel.querySelector('.aw-month-selected')).toHaveAttribute('data-horizon','30');
  await screen.findByRole('heading',{name:'Факт и прогноз на 20 июня 2025'});
  expect(path()).toEqual(monthPath);
  const lastDay=await handle('/analytics',{horizon:30}) as import('../src/api/types').AnalyticsSnapshot;
  const {number}=await import('../src/lib/format');
  const sumAvailable=(h:number)=>number(lastDay.dashboard.categories.reduce((v,c)=>v+c.forecast[h][0],0));
  expect(panel.querySelector('.aw-hour-ok-val')).toHaveTextContent(sumAvailable(23));

  await user.click(day);
  expect(day).toHaveAttribute('aria-pressed','true');
  expect(panel.querySelector('.aw-day-plot')).toHaveAttribute('data-points','24');
  expect(path()?.match(/M/g)).toHaveLength(1);
  const hours=controls.getByRole('slider',{name:'Время'});
  expect(hours).toHaveValue('23');
  expect(hours).toHaveAttribute('max','23');
  const requestCount=requests.filter(r=>r.includes('/analytics?')).length;
  fireEvent.change(hours,{target:{value:'0'}});
  expect(horizon).toHaveValue('30');
  expect(controls.getByRole('button',{name:'На час раньше'})).toBeDisabled();
  expect(panel.querySelector('.aw-hour-ok-val')).toHaveTextContent(sumAvailable(0));
  expect(requests.filter(r=>r.includes('/analytics?'))).toHaveLength(requestCount);
  await user.click(whole);
  expect(controls.getByRole('slider',{name:'Час периода'})).toHaveValue('696');
  expect(path()).toEqual(monthPath);
  await user.click(controls.getByRole('button',{name:'На час раньше'}));
  expect(horizon).toHaveValue('29');
  expect(controls.getByRole('slider',{name:'Час периода'})).toHaveValue('695');
  expect(controls.getByRole('slider',{name:'Час периода'})).toHaveAttribute('aria-valuetext',expect.stringContaining('23:00'));
  await screen.findByRole('heading',{name:'Факт и прогноз на 19 июня 2025'});
  // Верхний ползунок тоже меняет день, сохраняя час и режим.
  fireEvent.change(horizon,{target:{value:'1'}});
  expect(controls.getByRole('slider',{name:'Час периода'})).toHaveValue('23');
  await screen.findByRole('heading',{name:'Факт и прогноз на 22 мая 2025'});
  fireEvent.change(controls.getByRole('slider',{name:'Час периода'}),{target:{value:'0'}});
  expect(controls.getByRole('button',{name:'На час раньше'})).toBeDisabled();
  expect(requests.filter(r=>r.includes('/analytics/availability-month'))).toHaveLength(1);
});

it('горизонт аналитики сохраняет ползунок и обновляет все срезы и дату сценария', async () => {
  const user = userEvent.setup();
  open('/analytics');
  const avail = await screen.findByRole('region',{name:'Наличие на полках'});
  const slider = within(avail).getByRole('slider',{name:'Дней до прогноза'});
  expect(slider).toHaveAttribute('max','30');
  await waitFor(()=>expect(avail.querySelector('.aw-month-plot')).toHaveAttribute('data-days','30'));
  const line=()=>avail.querySelector('[data-series="baseline"]')?.getAttribute('d');
  const scenarioLine=()=>avail.querySelector('[data-series="scenario"]')?.getAttribute('d');
  const initialLine=line();
  const initialScenario=scenarioLine();
  expect(initialLine?.match(/M/g)).toHaveLength(30);
  expect(initialLine?.match(/L/g)).toHaveLength(690);
  expect(avail.querySelector('.aw-month-selected')).toHaveAttribute('data-horizon','7');
  fireEvent.change(slider,{target:{value:'1'}});
  fireEvent.change(slider,{target:{value:'30'}});
  expect(slider).toHaveValue('30');
  expect(await screen.findByRole('heading',{name:'Факт и прогноз на 20 июня 2025'})).toBeVisible();
  expect(within(avail).getByRole('slider',{name:'Дней до прогноза'})).toBe(slider);
  expect(line()).toEqual(initialLine);
  expect(scenarioLine()).toEqual(initialScenario);
  expect(avail.querySelector('.aw-month-selected')).toHaveAttribute('data-horizon','30');
  expect(requests.filter(r=>r.includes('/analytics/availability-month'))).toHaveLength(1);
  expect(requests.some(r=>r.includes('/analytics?')&&r.includes('horizon=30'))).toBe(true);
  const monthly=await handle('/analytics',{horizon:30}) as import('../src/api/types').AnalyticsSnapshot;
  const {number}=await import('../src/lib/format');
  expect(avail.querySelectorAll('.av-legend-row b')[2]).toHaveTextContent(number(monthly.day_curve[21].pairs));
  await user.click(within(avail).getByRole('button',{name:'День'}));
  expect(await screen.findByRole('heading',{name:'Факт и прогноз на 22 мая 2025'})).toBeVisible();
  expect(slider).toHaveValue('1');
  expect(line()).toEqual(initialLine);
  expect(scenarioLine()).toEqual(initialScenario);
  expect(avail.querySelector('.aw-month-selected')).toHaveAttribute('data-horizon','1');
  expect(requests.filter(r=>r.includes('/analytics/availability-month'))).toHaveLength(1);
  await user.click(screen.getByRole('link',{name:'Товары'}));
  await waitFor(()=>expect(requests.some(r=>r.includes('/products?')&&r.includes('horizon=1'))).toBe(true));
  const alternate=screen.getByRole('slider',{name:'Дней до прогноза'});
  fireEvent.change(alternate,{target:{value:'7'}});
  await waitFor(()=>expect(requests.some(r=>r.includes('/products?')&&r.includes('horizon=7'))).toBe(true));
  expect(await screen.findByRole('heading',{name:'Факт и прогноз на 28 мая 2025'})).toBeVisible();
  await user.click(within(screen.getByRole('navigation',{name:'Разделы'})).getByRole('link',{name:'Прогноз'}));
  await screen.findByRole('group',{name:'Горизонт прогноза'});
  expect(screen.getByRole('slider',{name:'Дней до прогноза'})).toHaveValue('7');
});

it('очередь: фильтр, обратная сортировка и карточка', async () => {
  const user = userEvent.setup();
  open('/risks');
  await screen.findByRole('heading', { name: 'Позиции и предупреждения' });
  const queue = within(document.getElementById('positions')!);
  await user.selectOptions(queue.getByLabelText('Город'), '1');
  await waitFor(() => expect(requests.some((u) => u.includes('city=1'))).toBe(true));
  await user.click(await screen.findByRole('button', { name: 'Риск' }));
  await user.click(screen.getByRole('button', { name: 'Риск' }));
  await waitFor(() =>
    expect(requests.some((u) => u.includes('sort=probability') && u.includes('descending=false'))).toBe(true),
  );
  await waitFor(() => expect(queue.getByRole('table')).toHaveAttribute('aria-busy', 'false'));
  await user.click((await queue.findAllByRole('button', { name: /^Магазин \d+, товар/ }))[0]);
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Почему такой риск')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('переходит между разделами', async () => {
  const user = userEvent.setup();
  open('/');
  const nav = within(await screen.findByRole('navigation', { name: /Разделы/ }));
  expect(nav.getAllByRole('link').map(x => x.textContent)).toEqual(['Обзор','Аналитика','Прогноз','Данные по моделям']);
  for (const name of ['Аналитика','Прогноз','Данные по моделям','Обзор']) {
    await user.click(nav.getByRole('link', { name }));
    await waitFor(() => expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page'));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name })).toBeVisible());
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
  ['/stores', 'Аналитика'],
  ['/products', 'Аналитика'],
  ['/data', 'Данные по моделям'],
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
  expect(screen.getByText(/scripts.engine all/)).toBeInTheDocument();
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
  expect(screen.getByRole('group', { name: /Train .*Calibration .*Test/ })).toBeVisible();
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
  await user.click(within(document.getElementById('positions')!).getByRole('button', { name: 'Сбросить' }));
  expect(screen.getByLabelText('Начало дефицита')).toHaveValue('');
});

it('меняет фильтр по категории с графика и открывает товар из рейтинга', async () => {
  const user = userEvent.setup();
  open('/analytics#history');
  await user.click(await screen.findByRole('button',{name:'По категориям'}));
  const bars = within(await screen.findByRole('group', { name: 'Дефицит по категориям' }));
  await user.click(bars.getByRole('button', { name: /Категория 0/ }));
  await screen.findByRole('heading',{name:'Товары'});
  const products = within(document.getElementById('product-analytics')!);
  expect(products.getByLabelText('Категория')).toHaveValue('0');
  const rank = within(await screen.findByRole('table', { name: 'Рейтинг · Товар' }));
  const first = rank.getAllByRole('link')[0];
  const id = first.textContent!.match(/\d+/)![0];
  await user.type(products.getByLabelText('Поиск по ID'), id);
  expect(rank.getAllByRole('link')).toHaveLength(1);
  await user.click(rank.getAllByRole('link')[0]);
  const dialog = await screen.findByRole('dialog',{name:'Товар '+id});
  expect(await within(dialog).findByRole('heading',{name:'Магазины с товаром'})).toBeVisible();
  expect(requests.some(req=>req.includes('/groups/products/'+id+'?')&&req.includes('category=0')&&req.includes('horizon=7'))).toBe(true);
  await user.click(within(dialog).getAllByRole('button',{name:/Открыть позицию: Магазин/})[0]);
  const pair=await screen.findByRole('dialog',{name:new RegExp('Магазин .*товар '+id)});
  expect(await within(pair).findByRole('heading',{name:'Почему такой риск'})).toBeVisible();
  await user.keyboard('{Escape}');
  expect(await screen.findByRole('dialog',{name:'Товар '+id})).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(document.getElementById('product-analytics')).toBeVisible();
});

it('интерактивный прогноз: горизонт, категория, порог и план закупок', async () => {
  const user = userEvent.setup();
  open('/forecast');
  expect(await screen.findByText('ML · закрытый месяц')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'День' }));
  expect(await screen.findByText('ML · закрытый месяц')).toBeVisible();
  await user.selectOptions(screen.getByLabelText('Группировка'), 'category');
  await user.click(screen.getByRole('button', { name: 'Месяц' }));
  expect(await screen.findByText('ML · закрытый месяц')).toBeVisible();
  await waitFor(() => expect(requests.some(u=>u.includes('days=30') && u.includes('group_by=category'))).toBe(true));
  expect(await screen.findByRole('table',{name:'План закупок'})).toBeVisible();
  for (const selector of ['.forecast-planning > .space-y-5 > .stats', '.scenario-leader', '#forecast-trend', '#forecast-validation', 'a[href="#forecast-trend"]', 'a[href="#forecast-validation"]']) {
    expect(document.querySelector(selector)).toBeNull();
  }
  expect(screen.queryByRole('heading',{name:'Где ожидается дефицит'})).not.toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Как читать прогноз'})).not.toBeInTheDocument();
  const category = screen.getByLabelText('Категория') as HTMLSelectElement;
  await user.selectOptions(category, category.options[1].value);
  await user.click(screen.getByRole('button',{name:'Рассчитать'}));
  await waitFor(() => expect(requests.some(u=>u.includes('category=') && u.includes('group_by=category'))).toBe(true));
  fireEvent.change(screen.getByRole('slider', {name:'Порог предупреждения'}),{target:{value:'0.75'}});
  await user.click(screen.getByRole('button',{name:'Рассчитать'}));
  await waitFor(() => expect(requests.some(u=>u.includes('threshold=0.75'))).toBe(true));
});

it('фактический дефицит фильтруется отдельно от прогноза', async () => {
  const user = userEvent.setup();
  open('/analytics');
  await screen.findByRole('heading', {name:'Аналитика', level:1});
  await user.click(await screen.findByRole('link',{name:'Все позиции'}));
  const filter = await screen.findByLabelText('Только фактический дефицит');
  await user.click(filter);
  expect(filter).toBeChecked();
  await waitFor(()=>expect(requests.some(x=>x.includes('observed_only=true') && x.includes('sort=oos_today'))).toBe(true));
});

it('обзор показывает период обучения без отдельного блока прогноза, а также пять показателей', async () => {
  open('/');
  const period = (await screen.findByText('Период обучения и калибровки')).closest('.overview-period')!;
  expect(within(period as HTMLElement).getByText('7 октября 2024 — 21 мая 2025')).toBeVisible();
  expect(document.querySelector('.overview-forecast-period')).toBeNull();
  expect(within(period as HTMLElement).queryByText(/Обучение \(Train\)/)).not.toBeInTheDocument();

  const stats = document.querySelector('.overview-stats .stats')!;
  expect(stats.querySelectorAll('.stat')).toHaveLength(5);
  const category = within(stats as HTMLElement).getByText('Категории').closest('.stat')!;
  expect(within(category as HTMLElement).getByText('5', { exact: true })).toBeVisible();
  expect(await within(category as HTMLElement).findByText('В прогнозе · в истории 5')).toBeVisible();
  expect(within(stats as HTMLElement).getByText('Позиций в прогнозе · 480')).toBeVisible();

  const flow = within(screen.getByRole('list', { name: 'Этапы работы проекта' }));
  expect(flow.getAllByRole('listitem').map(item => item.querySelector('.overview-flow-tech')?.textContent))
    .toEqual(['Hugging Face', 'Apache Spark', 'ML-модели', 'ClickHouse', 'FastAPI', 'React']);
  expect(flow.getAllByRole('listitem').filter(item => item.querySelector('.overview-flow-arrow'))).toHaveLength(5);
});

it('обзор использует границы отчёта и категории, если EDA недоступна', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const { pathname } = new URL(url, 'http://x');
    if (pathname === '/api/eda') return json({ detail: 'EDA недоступна' }, 503);
    if (pathname === '/api/report') return json(await handle('/report', {}));
    return json({});
  }));
  open('/');
  expect(await screen.findByText('Период обучения и калибровки')).toBeVisible();
  expect(screen.getByText('7 октября 2024 — 21 мая 2025')).toBeVisible();
  expect(screen.queryByText('22 мая 2025 — 20 июня 2025')).not.toBeInTheDocument();
  expect(screen.queryByText(/Обучение \(Train\)/)).not.toBeInTheDocument();
  const category = screen.getByText('Категории').closest('.stat')!;
  expect(within(category as HTMLElement).getByText('5', { exact: true })).toBeVisible();
  expect(within(category as HTMLElement).getByText('В прогнозе', { exact: true })).toBeVisible();
});

it('дата отсечения и выбранная дата прогноза синхронизируются между вкладками', async () => {
  const user = userEvent.setup();
  open('/analytics');
  const nav = within(await screen.findByRole('navigation', { name: 'Разделы' }));
  expect(await screen.findByText('Факт обучения · до 21 мая 2025')).toBeInTheDocument();
  const header = within(document.querySelector('.asof') as HTMLElement);
  expect(screen.getByText('Прогноз · 28 мая 2025')).toBeInTheDocument();
  expect(screen.queryByText(/магазинов · .*товаров/)).not.toBeInTheDocument();
  expect(header.getByText('Обучение до 21 мая')).toBeInTheDocument();
  expect(header.getByText('Прогноз на 28 мая')).toHaveAttribute('title', expect.stringContaining('максимум 20 июня 2025'));
  expect(header.getByText('Прогноз на 28 мая')).toBeInTheDocument();

  await user.click(nav.getByRole('link', {name:'Прогноз'}));
  await user.click(await within(await screen.findByRole('group',{name:'Горизонт прогноза'})).findByRole('button',{name:'Месяц'}));
  expect(header.getByText('Прогноз на 20 июня')).toBeInTheDocument();
  expect(await screen.findByRole('heading', {name:'20 июня 2025'})).toBeInTheDocument();

  const slider = screen.getByRole('slider', {name:'Дней до прогноза'});
  expect(slider).toHaveAttribute('max','30');
  expect(screen.getByText('Доступно: 22.05–20 июня 2025')).toBeVisible();
  fireEvent.change(slider,{target:{value:'12'}});
  expect(header.getByText('Прогноз на 2 июня')).toBeInTheDocument();
  expect(within(document.querySelector('.scenario-date') as HTMLElement).getByText('2 июня 2025')).toBeInTheDocument();
  expect(screen.getByText('Настройки изменены. Рассчитайте сценарий.')).toBeInTheDocument();
  // Сохранённый результат не должен меняться до применения нового горизонта.
  expect(screen.getByRole('heading', {name:'20 июня 2025'})).toBeInTheDocument();

  await user.click(nav.getByRole('link', {name:'Аналитика'}));
  expect(await screen.findByText('Прогноз · 2 июня 2025')).toBeInTheDocument();
  expect(screen.getByText('Факт обучения · до 21 мая 2025')).toBeInTheDocument();
  expect(screen.queryByText(/Факт за 21 мая 2025 и предупреждения на 22 мая 2025/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Срез перед закрытым месяцем/)).not.toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'Факт и прогноз на 2 июня 2025' })).toBeVisible();

  await user.click(nav.getByRole('link', {name:'Прогноз'}));
  await screen.findByRole('group',{name:'Горизонт прогноза'});
  expect(screen.getByRole('slider', {name:'Дней до прогноза'})).toHaveValue('12');
  await user.click(screen.getByRole('button', {name:'Рассчитать'}));
  await waitFor(()=>expect(requests.filter(url=>url.includes('/scenario')).some(url=>url.includes('days=12'))).toBe(true));
  expect(await screen.findByRole('heading', {name:'2 июня 2025'})).toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'День'}));
  expect(header.getByText('Прогноз на 22 мая')).toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'Сбросить'}));
  expect(header.getByText('Прогноз на 28 мая')).toBeInTheDocument();
});

it('топ-10 фактических дефицитов отсортирован и открывает карточку всего магазина', async () => {
  const user = userEvent.setup();
  open('/analytics');
  const top = await screen.findByRole('table', {name:'Топ-10 магазинов по длительности дефицита'});
  const rows = within(top).getAllByRole('row').slice(1);
  expect(rows).toHaveLength(10);
  const hours = rows.map(r => Number(r.querySelector('.observed-hours strong')!.textContent!.replace(/[^0-9]/g,'')));
  expect(hours).toEqual([...hours].sort((a,b)=>b-a));
  expect(hours.every(h=>h>0)).toBe(true);
  await waitFor(()=>expect(requests.some(r=>r.includes('/analytics?') && r.includes('horizon=7'))).toBe(true));
  expect(screen.queryByRole('link', {name:'Показать позиции с фактическим дефицитом'})).not.toBeInTheDocument();
  expect(screen.getByRole('heading',{name:'Аналитика',level:1}).closest('.page-title')!.querySelector('.page-subtitle')).toBeNull();

  const storeButton = within(rows[0]).getByRole('button',{name:/Магазин /});
  const store = storeButton.textContent!.match(/\d+/)![0];
  await user.click(storeButton);
  const drawer = await screen.findByRole('dialog',{name:'Карточка магазина '+store});
  expect(await within(drawer).findByRole('heading',{name:'Факт за 28 мая 2025'})).toBeInTheDocument();
  expect(within(drawer).getByRole('heading',{name:'Прогноз на 28 мая 2025'})).toBeInTheDocument();
  expect(within(drawer).getByText('Позиций с известным фактом')).toBeInTheDocument();
  expect(within(drawer).getByText('Позиций с дефицитом')).toBeInTheDocument();
  const products = await within(drawer).findByRole('table',{name:'Товары магазина с дефицитом'});
  const productRows = await handle('/predictions',{store:Number(store), observed_only:true, sort:'probability', descending:true, limit:10, horizon:7}) as import('../src/api/types').PredictionPage;
  expect([...products.querySelectorAll('tbody tr td:first-child b')].map(e=>e.textContent)).toEqual(productRows.rows.map(r=>'Товар '+r.product_id));
  expect(productRows.rows.map(r=>r.probability)).toEqual(productRows.rows.map(r=>r.probability).sort((a,b)=>b-a));
  expect(requests.some(r=>r.includes('store='+store+'&') && r.includes('limit=1') && !r.includes('observed_only=true'))).toBe(true);
  expect(requests.some(r=>r.includes('store='+store+'&') && r.includes('limit=10') && r.includes('observed_only=true') && r.includes('sort=probability'))).toBe(true);
  await user.keyboard('{Escape}');
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'Карточка магазина '+store})).not.toBeInTheDocument());
  expect(storeButton).toHaveFocus();
  await user.click(storeButton);
  await user.click(await screen.findByRole('link',{name:'Все позиции магазина'}));
  expect(within(document.getElementById('positions')!).getByLabelText('Магазин, ID')).toHaveValue(store);
});

it('KPI, таблицы и подписи используют фактические срезы выбранного горизонта', async () => {
  const user = userEvent.setup();
  open('/analytics');
  const nav = within(await screen.findByRole('navigation', { name: 'Разделы' }));
  const readStats = async (date: string, horizon: number) => {
    await screen.findByRole('heading', { name: 'Факт и прогноз на ' + date });
    const network = document.getElementById('next-cycle')!;
    const stats = within(network.querySelector('.stats') as HTMLElement);
    expect(stats.getByText(new RegExp('ассортимента · ' + date))).toBeVisible();
    expect(stats.getByText(new RegExp('ч на позицию с дефицитом · ' + date))).toBeVisible();
    expect(stats.getByText(new RegExp('Риск от .* · ' + date))).toBeVisible();
    expect(stats.getByText(new RegExp('норм. ед. · ' + date))).toBeVisible();
    expect(within(network).queryByText(/Срез перед закрытым месяцем/)).not.toBeInTheDocument();
    const actual = await handle('/analytics', { horizon }) as import('../src/api/types').AnalyticsSnapshot;
    const { number, percent } = await import('../src/lib/format');
    const values = [...network.querySelectorAll('.stats .stat dd:first-of-type')].map(e=>e.textContent);
    expect(values).toEqual([
      number(actual.observed_pairs), number(actual.observed_stockouts), number(actual.observed_hours),
      number(actual.summary.alerts), percent(actual.summary.lost_demand / actual.summary.demand, 1)
    ]);
    await screen.findByRole('table',{name:'Топ-10 магазинов по длительности дефицита'});
    await user.click(screen.getByRole('link',{name:'Товары'}));
    await waitFor(()=>expect(requests.some(r=>r.includes('/products?') && r.includes('horizon='+horizon))).toBe(true));
    return values;
  };
  const week = await readStats('28 мая 2025', 7);
  await user.click(nav.getByRole('link',{name:'Прогноз'}));
  await user.click(await within(await screen.findByRole('group',{name:'Горизонт прогноза'})).findByRole('button',{name:'Месяц'}));
  await user.click(nav.getByRole('link',{name:'Аналитика'}));
  const month = await readStats('20 июня 2025', 30);
  expect(month).not.toEqual(week);
  await user.click(nav.getByRole('link',{name:'Прогноз'}));
  await user.click(await within(await screen.findByRole('group',{name:'Горизонт прогноза'})).findByRole('button',{name:'День'}));
  await user.click(nav.getByRole('link',{name:'Аналитика'}));
  expect(await readStats('22 мая 2025', 1)).not.toEqual(month);
});

it('закрытый месяц содержит 30 дней и факт для выбранной модели', async () => {
  open('/models');
  const table = await screen.findByRole('table',{name:'Результаты закрытого месяца по дням'});
  expect(within(table).getAllByRole('row')).toHaveLength(31);
  expect(within(table).getByRole('columnheader',{name:'Факт'})).toBeVisible();
  expect(screen.getAllByText('Дата отсечения')[0]).toBeVisible();
});

it('реальные границы из отчёта: 21 мая в шапке, 28 мая для недели, 20 июня максимум', async () => {
  const mock = await handle('/report', {}) as import('../src/api/types').Report;
  const real = {
    ...mock, source: 'real', asof: '2025-05-21', target_date: '2025-05-22',
    splits: { ...mock.splits, train: { ...mock.splits.train, start: '2023-06-05', end: '2025-03-31' } },
    holdout: { ...mock.holdout!, origin: '2025-05-21', first: '2025-05-22', last: '2025-06-20', latest_observed: '2025-07-20' },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const { pathname } = new URL(url, 'http://x');
    if (pathname === '/api/report') return json(real);
    if (pathname === '/api/eda') return json(await handle('/eda', {}));
    return json({});
  }));
  open('/');
  const period = (await screen.findByText('Период обучения и калибровки')).closest('.overview-period')!;
  expect(within(period as HTMLElement).getByText('5 июня 2023 — 21 мая 2025')).toBeVisible();
  expect(screen.queryByText('22 мая 2025 — 20 июня 2025')).not.toBeInTheDocument();
  const header = within(document.querySelector('.asof') as HTMLElement);
  expect(header.getByText('Обучение до 21 мая')).toBeVisible();
  expect(header.getByText('Прогноз на 28 мая')).toHaveAttribute('title', expect.stringContaining('максимум 20 июня 2025'));
});

it('наличие, фильтр категорий и поиск магазинов используют одну выбранную дату', async () => {
  const user = userEvent.setup();
  open('/analytics');
  const avail = await screen.findByRole('region',{name:'Наличие на полках'});
  const top = await screen.findByRole('region',{name:'Топ-10 · где дольше всего не было товара'});
  expect(within(avail).getByText('В наличии',{exact:true})).toBeVisible();
  expect(within(avail).getByText('Риск дефицита',{exact:true})).toBeVisible();
  expect(within(avail).getByText('Нет в наличии',{exact:true})).toBeVisible();
  const cat=avail.querySelector<HTMLButtonElement>('.av-cat')!;
  await user.click(cat);
  expect(cat).toHaveAttribute('aria-pressed','true');
  expect(within(top).getByText(/Категория .* магазинов/)).toBeVisible();
  await user.click(within(avail).getByRole('button',{name:'Сбросить категорию'}));
  expect(cat).toHaveAttribute('aria-pressed','false');
  const table=within(top).getByRole('table');
  await user.click(within(table).getByRole('button',{name:'Часы без товара'}));
  expect(within(table).getByRole('columnheader',{name:'Часы без товара'})).toHaveAttribute('aria-sort','ascending');
  await user.type(within(top).getByRole('textbox',{name:'Поиск по таблице'}),'999999');
  expect(within(top).getByText('По запросу ничего не найдено.')).toBeVisible();
  expect(within(top).getByRole('button',{name:'CSV'})).toBeDisabled();
  await user.click(within(top).getByRole('button',{name:'Очистить поиск'}));
  expect(within(top).getByRole('table')).toBeVisible();
});

it('аналитика показывает только выбранный рабочий раздел и один исторический график', async () => {
  const user=userEvent.setup();
  open('/analytics');
  const nav=within(await screen.findByRole('navigation',{name:'Разделы аналитики'}));
  expect(nav.getByRole('link',{name:'Состояние сети'})).toHaveAttribute('aria-current','location');
  expect(screen.queryByRole('heading',{name:'Прогноз по магазинам'})).not.toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Исторические закономерности'})).not.toBeInTheDocument();
  await user.click(nav.getByRole('link',{name:'История'}));
  expect(await screen.findByRole('img',{name:'Доля дней с дефицитом по месяцам'})).toBeInTheDocument();
  expect(screen.queryByRole('region',{name:'Наличие на полках'})).not.toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'По часам'}));
  expect(screen.getByRole('img',{name:'Доля пустых полок по часам от 00:00'})).toBeInTheDocument();
  expect(screen.queryByRole('img',{name:'Доля дней с дефицитом по месяцам'})).not.toBeInTheDocument();
  await user.click(nav.getByRole('link',{name:'Магазины'}));
  expect(await screen.findByRole('table',{name:'Рейтинг · Магазин'})).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Город'),'1');
  expect(nav.getByRole('link',{name:'Магазины'})).toHaveAttribute('aria-current','location');
  expect(screen.getByLabelText('Город')).toHaveValue('1');
  expect(document.querySelectorAll('.analytics-kpis .ak-card')).toHaveLength(5);
});


it('наличие определяется фактом и вероятностью 50%, а не порогом предупреждения', async () => {
  type Snapshot = import('../src/api/types').AnalyticsSnapshot;
  const allLow = await handle('/analytics',{horizon:1,threshold:0}) as Snapshot;
  const allHigh = await handle('/analytics',{horizon:1,threshold:1}) as Snapshot;
  expect(allLow.summary.alerts).toBe(allLow.summary.pairs);
  expect(allHigh.summary.alerts).toBeLessThan(allLow.summary.alerts);
  expect(allLow.dashboard.categories).toEqual(allHigh.dashboard.categories);
  const counts = allLow.dashboard.categories.reduce((a,c)=>a.map((v,i)=>v+c.fact[i]),[0,0,0,0]);
  expect(counts[0]).toBeGreaterThan(0);
  expect(counts[2]).toBe(allLow.observed_stockouts);
  expect(counts[0]+counts[1]+counts[2]).toBe(allLow.observed_pairs);
  expect(counts.reduce((a,b)=>a+b,0)).toBe(allLow.summary.pairs);
});

it('предупреждения устанавливают порог на ползунке; ручной риск снимает галочку, факт независим', async () => {
  const user = userEvent.setup();
  open('/risks?risk=0.327&observed=1');
  const risk = await screen.findByRole('slider', { name: /Риск от/ });
  const alerts = screen.getByRole('checkbox', { name: /Только предупреждения от/ });
  const observed = screen.getByRole('checkbox', { name: 'Только фактический дефицит' });
  const predictionRequests = () => requests.filter(r => r.includes('/predictions?')).map(r => new URL(r, 'http://x').searchParams);
  expect(risk).toHaveAttribute('step', '0.001');
  expect(risk).toHaveAccessibleName('Риск от 32,7%');
  expect(observed).toBeChecked();
  await user.click(alerts);
  expect(alerts).toBeChecked();
  expect(risk).toHaveValue('0.167');
  expect(risk).toHaveAccessibleName('Риск от 16,7%');
  fireEvent.pointerUp(risk);
  expect(alerts).toBeChecked();
  await waitFor(() => {
    const q = predictionRequests().at(-1)!;
    expect(q.get('alerts_only')).toBe('true');
    expect(q.has('min_risk')).toBe(false);
    expect(q.get('observed_only')).toBe('true');
  });
  fireEvent.change(risk, { target: { value: '0.431' } });
  expect(alerts).not.toBeChecked();
  fireEvent.keyUp(risk, { key: 'ArrowRight' });
  expect(risk).toHaveAccessibleName('Риск от 43,1%');
  expect(alerts).not.toBeChecked();
  expect(observed).toBeChecked();
  await waitFor(() => {
    const q = predictionRequests().at(-1)!;
    expect(q.get('min_risk')).toBe('0.431');
    expect(q.get('alerts_only')).not.toBe('true');
    expect(q.get('observed_only')).toBe('true');
  });
});

it('порог предупреждений отображается при открытии ссылки, отключается и сбрасывается', async () => {
  const user = userEvent.setup();
  open('/risks?alerts=1');
  const risk = await screen.findByRole('slider', { name: /Риск от/ });
  const alerts = screen.getByRole('checkbox', { name: /Только предупреждения от/ });
  expect(alerts).toBeChecked();
  expect(risk).toHaveValue('0.167');
  await user.click(alerts);
  expect(alerts).not.toBeChecked();
  expect(risk).toHaveValue('0');
  await user.click(alerts);
  expect(risk).toHaveValue('0.167');
  await user.click(screen.getByRole('button', { name: 'Сбросить' }));
  expect(alerts).not.toBeChecked();
  expect(risk).toHaveValue('0');
});

it('фильтры и Excel в одной сетке, скачивание использует всю отфильтрованную выборку', async () => {
  const user = userEvent.setup();
  open('/risks?risk=0.431&observed=1&city=0');
  const button = await screen.findByRole('button', {name:'Excel'});
  const grid = button.closest('.filter-fields');
  expect(grid).toContainElement(screen.getByRole('checkbox', {name:'Только фактический дефицит'}));
  expect(grid).toContainElement(screen.getByRole('button', {name:'Сбросить'}));
  const {riskHeaders} = await import('../src/features/risks/riskExcel');
  const originalFetch=globalThis.fetch;
  const fetchMock=vi.fn((url: string, init?:RequestInit) => {
    if(url.includes('/predictions.csv?')){
      requests.push(url);
      return Promise.resolve(new Response(riskHeaders.join(';')+'\n2025-05-28;0;2;3;2;0,4310;12:00;1,5000;0,5000;3,0000\n'));
    }
    return originalFetch(url,init);
  });
  vi.stubGlobal('fetch', fetchMock);
  const oldCreate=Object.getOwnPropertyDescriptor(URL,'createObjectURL');
  const oldRevoke=Object.getOwnPropertyDescriptor(URL,'revokeObjectURL');
  const create=vi.fn(()=> 'blob:excel-test');
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:create});
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()});
  let name='';
  const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){name=this.download;});
  try {
    await user.click(button);
    await waitFor(()=>expect(create).toHaveBeenCalledOnce());
    expect(name).toMatch(/^stockout_.*\.xlsx$/);
    const q=new URL(requests.find(r=>r.includes('/predictions.csv?'))!,'http://x').searchParams;
    expect(q.get('min_risk')).toBe('0.431');
    expect(q.get('observed_only')).toBe('true');
    expect(q.get('city')).toBe('0');
    expect(q.has('limit')).toBe(false);
    expect(q.has('offset')).toBe(false);
  } finally {
    click.mockRestore();
    if(oldCreate) Object.defineProperty(URL,'createObjectURL',oldCreate); else Reflect.deleteProperty(URL,'createObjectURL');
    if(oldRevoke) Object.defineProperty(URL,'revokeObjectURL',oldRevoke); else Reflect.deleteProperty(URL,'revokeObjectURL');
    vi.stubGlobal('fetch',originalFetch);
  }
});

it('план закупок использует выбранную дату, реальные потери и учтённые пополнения', async () => {
  const user=userEvent.setup();
  open('/forecast');
  const table=await screen.findByRole('table',{name:'План закупок'});
  const data=await handle('/predictions',{horizon:7,limit:Infinity,offset:0}) as import('../src/api/types').PredictionPage;
  const {number}=await import('../src/lib/format');
  const summary=await screen.findByRole('region',{name:'Сводка закупок'});
  expect(summary).toHaveTextContent(number(data.rows.reduce((sum,r)=>sum+r.lost_demand,0),2));
  expect(requests.some(r=>r.includes('/predictions.csv?')&&r.includes('horizon=7'))).toBe(true);
  const kpi=summary.querySelector('.fp-order-kpis strong')!;
  const before=kpi.textContent;
  fireEvent.change(screen.getByRole('slider',{name:/Доп. закупка к обычному объёму/}),{target:{value:'20'}});
  expect(kpi.textContent).not.toEqual(before);
  const after=kpi.textContent;
  const qty=within(table).getAllByRole('spinbutton')[0];
  fireEvent.change(qty,{target:{value:'100000'}});
  fireEvent.blur(qty);
  expect(kpi.textContent).toEqual(after); // fixed percentage of ordinary volume, independent of extra confirmed stock
  expect(summary.querySelector('.fp-math b')?.textContent).toBe(number(100000,2));
  expect(screen.getByRole('button',{name:'Скачать Excel'})).toBeEnabled();
  await user.click(screen.getByRole('button',{name:'День'}));
  await waitFor(()=>expect(requests.some(r=>r.includes('/predictions.csv?')&&r.includes('horizon=1'))).toBe(true));
  expect(await screen.findByRole('region',{name:'Сводка закупок'})).toHaveTextContent('22 мая 2025');
});

it('фильтры плана закупок синхронно меняют сводку, покрытие и таблицу', async () => {
  const user=userEvent.setup();
  open('/forecast');
  const table=await screen.findByRole('table',{name:'План закупок'});
  const summary=screen.getByRole('region',{name:'Сводка закупок'});
  const conditions=screen.getByRole('region',{name:'Условия заказа'});
  const plan=screen.getByRole('region',{name:'План закупок по магазинам и товарам'});
  const data=await handle('/predictions',{horizon:7,limit:Infinity,offset:0}) as import('../src/api/types').PredictionPage;
  const {number,percent}=await import('../src/lib/format');
  const {planOrders,summarize,allocateScenarioOrders,baseOrderAmount,ordinaryOrderAmount,orderAmountForPercent}=await import('../src/features/forecast/procurement');
  const {slotTime}=await import('../src/lib/format');
  const model=await handle('/scenario',{horizon:7}) as import('../src/api/types').ScenarioResult;
  const risk=within(plan).getByRole('slider',{name:/Риск от/});
  const alerts=within(plan).getByRole('checkbox',{name:/Только предупреждения от/});
  const kpis=()=>Array.from(summary.querySelectorAll('.fp-order-kpis strong')).map(n=>n.textContent);
  const check=(min:number, store:number|undefined, reserve=0)=>{
    const rows=data.rows.filter(r=>r.probability>=min&&(store===undefined||r.store_id===store));
    const orders=planOrders(rows.map(r=>({date:r.target_date,city:r.city_id,store:r.store_id,product:r.product_id,risk:r.probability,onset:slotTime(r.onset_slot),loss:r.lost_demand,demand:r.demand_forecast})),0,{});
    const totals=summarize(orders);
    const base=baseOrderAmount(orders);
    const amount=base?orderAmountForPercent(ordinaryOrderAmount(orders),reserve):0;
    const allocated=allocateScenarioOrders(orders,amount);
    const remaining=allocated.reduce((a,r)=>a+r.after,0);
    const surplus=allocated.reduce((a,r)=>a+r.reserveAfter,0);
    expect(kpis()).toEqual([number(amount,2),number(remaining>1e-8||Math.round(surplus*100)===0?remaining:surplus,2),number(totals.demand,2),number(new Set(allocated.filter(r=>r.ordered>0).map(r=>r.store)).size)]);
    expect(conditions.querySelector('.fp-math-total b')).toHaveTextContent(number(base,2));
    expect(summary.querySelector('.fp-coverage-top strong')).toHaveTextContent(totals.demand?percent(Math.max(0,totals.demand-totals.loss)/totals.demand,1)+' → '+percent((Math.max(0,totals.demand-totals.loss)+allocated.reduce((a,r)=>a+r.closed,0))/totals.demand,1):'—');
    expect(within(table).queryAllByRole('row')).toHaveLength(Math.min(20,rows.length)+1);
  };
  expect(screen.queryByRole('region',{name:'Где нужно пополнение'})).not.toBeInTheDocument();
  expect(within(plan).queryByRole('checkbox',{name:'К заказу'})).not.toBeInTheDocument();
  expect(summary).toContainElement(conditions);
  expect(risk).toHaveAttribute('step','0.001');
  const store=data.rows[0].store_id;
  await user.selectOptions(within(plan).getByRole('combobox',{name:'Магазин плана закупок'}),String(store));
  check(0,store);
  await user.click(alerts);
  expect(risk).toHaveValue(String(Math.round(model.threshold*1000)/1000));
  check(model.threshold,store);
  fireEvent.change(risk,{target:{value:'0.7'}});
  expect(alerts).not.toBeChecked();
  check(.7,store);
  fireEvent.change(within(conditions).getByRole('slider',{name:/Доп. закупка к обычному объёму/}),{target:{value:'20'}});
  check(.7,store,20);
  fireEvent.change(risk,{target:{value:'1'}});
  check(1,store,20);
  fireEvent.change(risk,{target:{value:'0'}});
  check(0,store,20);
  const limit=within(conditions).getByRole('spinbutton',{name:'Дополнительный заказ, норм. ед.'});
  const slider=within(conditions).getByRole('slider',{name:/Доп. закупка к обычному объёму/}) as HTMLInputElement;
  const effect=within(summary).getByRole('region',{name:'Эффект планируемого заказа'});
  const storeRows=planOrders(data.rows.filter(r=>r.store_id===store).map(r=>({date:r.target_date,city:r.city_id,store:r.store_id,product:r.product_id,risk:r.probability,onset:slotTime(r.onset_slot),loss:r.lost_demand,demand:r.demand_forecast})),0,{});
  const baseline=baseOrderAmount(storeRows);
  const ordinary=ordinaryOrderAmount(storeRows);
  fireEvent.change(limit,{target:{value:'0'}});
  expect(kpis()[0]).toBe(number(0,2));
  expect(Number(slider.value)).toBe(0);
  expect(kpis()[1]).not.toBe(number(0,2));
  expect(effect.querySelector('.fp-effect-kpis strong')).toHaveTextContent(kpis()[1]!);
  fireEvent.change(limit,{target:{value:'1'}});
  expect(kpis()[0]).toBe(number(1,2));
  expect(Number(slider.value)).toBeCloseTo(1/ordinary*100,5);
  fireEvent.change(slider,{target:{value:'25'}});
  expect(limit).toHaveValue(orderAmountForPercent(ordinary,25));
  check(0,store,25);
  fireEvent.change(slider,{target:{value:'0'}});
  expect(limit).toHaveValue(0);
  expect(kpis()[1]).not.toBe(number(0,2));
  fireEvent.change(limit,{target:{value:String(ordinary*2)}});
  expect(Number(slider.value)).toBeCloseTo(200,5);
  expect(kpis()[0]).toBe(number(ordinary*2,2));
  expect(kpis()[1]).toBe(number(ordinary*2-storeRows.reduce((a,r)=>a+r.remaining,0),2));
  expect(summary.querySelector('.fp-order-kpis > div:nth-child(2) strong')).toHaveClass('fp-text-reserve');
  await user.click(within(conditions).getByRole('button',{name:'Авто'}));
  expect(limit).toHaveValue(baseline);
  check(0,store,baseline/ordinary*100);
  expect(effect.querySelector('.fp-effect-kpis strong')).toHaveTextContent(kpis()[1]!);
  expect(summary.querySelector('.fp-unit-note')).not.toBeInTheDocument();
});


it('индикатор покрытия различает дефицит, точное покрытие и резерв',async()=>{
  const {Procurement}=await import('../src/features/forecast/Procurement');
  const {number}=await import('../src/lib/format');
  const report=await handle('/report',{}) as import('../src/api/types').Report;
  const result=await handle('/scenario',{horizon:7}) as import('../src/api/types').ScenarioResult;
  const row={date:result.target_date,city:0,store:4,product:8,risk:.4,onset:'12:00',demand:110,loss:10};
  const props={rows:[row],report,result,reserve:0,setReserve:vi.fn(),confirmed:{},setConfirmed:vi.fn()};
  const view=render(<Procurement {...props}/>);
  const summary=screen.getByRole('region',{name:'Сводка закупок'});
  const top=()=>summary.querySelector('.fp-order-kpis > div:nth-child(2) strong');
  const effect=()=>summary.querySelector('.fp-effect-kpis strong');
  expect(summary.querySelectorAll('.fp-effect-kpis > div')).toHaveLength(2);
  expect(within(summary).queryByText('Останется резерв')).not.toBeInTheDocument();
  const status=()=>summary.querySelector('.fp-effect-status');
  const input=screen.getByRole('spinbutton',{name:'Дополнительный заказ, норм. ед.'});
  const check=(amount:number,shown:number,color:string,short:boolean,extra:boolean)=>{
    fireEvent.change(input,{target:{value:String(amount)}});
    expect(top()).toHaveClass(color);
    expect(effect()).toHaveClass(color);
    expect(top()).toHaveTextContent(number(shown,2));
    expect(effect()).toHaveTextContent(number(shown,2));
    expect(status()).toHaveAttribute('data-short',String(short));
    expect(status()).toHaveAttribute('data-reserve',String(extra));
  };
  check(5,5,'text-beet',true,false);
  check(10,0,'text-leaf',false,false);
  check(15,5,'fp-text-reserve',false,true);
  expect(status()).toHaveTextContent('Резерв сверх спроса — 5,00');
  // Surplus on another SKU must not hide an uncovered shortage.
  fireEvent.change(input,{target:{value:'0'}});
  view.rerender(<Procurement {...props} rows={[row,{...row,product:9}]} confirmed={{[row.date+':4:9']:20}}/>);
  expect(top()).toHaveClass('text-beet');
  expect(top()).toHaveTextContent(number(10,2));
  expect(status()).toHaveAttribute('data-reserve','false');
});

it('процент доп. закупки сохраняется между прогнозом и аналитикой и пересчитывает сценарий всего месяца', async () => {
  const user=userEvent.setup();
  open('/analytics');
  const avail=await screen.findByRole('region',{name:'Наличие на полках'});
  await waitFor(()=>expect(avail.querySelector('.aw-month-plot')).toHaveAttribute('data-days','30'));
  const line=(el:HTMLElement,key:string)=>el.querySelector('[data-series="'+key+'"]')?.getAttribute('d');
  const original=avail.querySelector('.sh-legend .aw-label-base')?.textContent;
  const actual=document.querySelector('.analytics-kpis')!.querySelectorAll('.ak-card');
  const originalFact=actual[1].querySelector('dd')?.textContent;
  const nav=()=>within(screen.getByRole('navigation',{name:'Разделы'}));
  await user.click(nav().getByRole('link',{name:'Прогноз'}));
  const slider=await screen.findByRole('slider',{name:/Доп. закупка к обычному объёму/});
  fireEvent.change(slider,{target:{value:'20'}});
  await user.click(nav().getByRole('link',{name:'Аналитика'}));
  const changed=await screen.findByRole('region',{name:'Наличие на полках'});
  await waitFor(()=>expect(changed.querySelector('.aw-month-plot')).toHaveAttribute('data-days','30'));
  expect(changed.querySelector('.sh-legend .aw-label-base')?.textContent).toBe(original);
  expect(line(changed,'scenario')).not.toBe(line(changed,'baseline'));
  const kpis=document.querySelector('.analytics-kpis')!;
  expect(kpis.querySelectorAll('.ak-card')[1].querySelector('dd')?.textContent).toBe(originalFact);
  const snap=await handle('/analytics',{horizon:7}) as import('../src/api/types').AnalyticsSnapshot;
  const {lossAfterPurchase}=await import('../src/features/analytics/purchaseScenario');
  const {number}=await import('../src/lib/format');
  expect(kpis.querySelectorAll('.ak-card')[4]).toHaveTextContent(number(lossAfterPurchase(snap.summary.demand,snap.summary.lost_demand,20),2)+' норм. ед.');
  fireEvent.change(within(changed).getByRole('slider',{name:'Дней до прогноза'}),{target:{value:'30'}});
  await screen.findByRole('heading',{name:'Факт и прогноз на 20 июня 2025'});
  expect(line(changed,'scenario')).not.toBe(line(changed,'baseline'));
  await user.click(nav().getByRole('link',{name:'Прогноз'}));
  expect(Number((await screen.findByRole('slider',{name:/Доп. закупка к обычному объёму/}) as HTMLInputElement).value)).toBeCloseTo(20,1);
});

it('карточка товара учитывает общий процент закупки на графиках и не подменяет факт',async()=>{
  const user=userEvent.setup();
  open('/forecast');
  const slider=await screen.findByRole('slider',{name:/Доп. закупка к обычному объёму/});
  fireEvent.change(slider,{target:{value:'20'}});
  await user.click(within(screen.getByRole('navigation',{name:'Разделы'})).getByRole('link',{name:'Аналитика'}));
  await user.click(await screen.findByRole('link',{name:'Все позиции'}));
  const queue=within(document.getElementById('positions')!);
  const row=(await queue.findAllByRole('button',{name:/^Магазин \d+, товар/}))[0];
  const ids=row.getAttribute('aria-label')?.match(/\d+/g)??row.textContent!.match(/\d+/g)!;
  await user.click(row);
  const dialog=await screen.findByRole('dialog');
  const card=within(dialog);
  await card.findByText(/Сценарий закупки:/);
  const snap=await handle('/analytics',{horizon:7}) as import('../src/api/types').AnalyticsSnapshot;
  const pair=await handle('/pairs/'+ids[0]+'/'+ids[1],{horizon:7}) as import('../src/api/types').Pair;
  const {purchaseCoverage}=await import('../src/features/analytics/purchaseScenario');
  const {pairScenario}=await import('../src/features/risks/pairScenario');
  const {number,percent}=await import('../src/lib/format');
  const scenario=pairScenario(pair.prediction,1-purchaseCoverage(snap.summary.demand,snap.summary.lost_demand,20));
  expect(card.getByText('С доп. закупкой: '+percent(scenario.adjustedRisk.at(-1),1))).toBeVisible();
  expect(card.getByText('Часов без товара').closest('div')).toHaveTextContent(number(scenario.adjustedHours,1));
  expect(card.getByText('Потери спроса').closest('div')).toHaveTextContent(number(scenario.adjustedLoss,2));
  expect(card.getByText(/Ромбы на .* — прогноз, не факт:/)).toBeVisible();
  expect(card.getByRole('img',{name:'Ожидаемый спрос по часам'})).toBeVisible();
});


it('карточка магазина охватывает все товары выбранного магазина и применяет сценарий закупки', async () => {
  const user = userEvent.setup();
  open('/analytics#store-analytics');
  const rank = await screen.findByRole('table',{name:'Рейтинг · Магазин'});
  const first = within(rank).getAllByRole('link')[0];
  const id = Number(first.textContent!.match(/\d+/)![0]);
  await user.click(first);
  const dialog = await screen.findByRole('dialog',{name:'Магазин '+id});
  expect(await within(dialog).findByRole('heading',{name:'Товары магазина'})).toBeVisible();
  const data = await handle('/groups/stores/'+id,{horizon:7}) as import('../src/api/types').GroupDetail;
  expect(data.rows.every(r=>r.store_id===id)).toBe(true);
  const {aggregateGroup} = await import('../src/features/risks/GroupDrawer');
  const base = aggregateGroup(data.rows,1);
  const scenario = aggregateGroup(data.rows,0.5);
  expect(base.scenario.baselineLoss).toBeCloseTo(data.rows.reduce((n,r)=>n+r.lost_demand,0));
  expect(scenario.scenario.adjustedLoss).toBeCloseTo(base.scenario.baselineLoss/2);
  expect(scenario.scenario.baselineRisk).toEqual(base.scenario.baselineRisk);
  expect(scenario.profile).toEqual(base.profile);
  expect(scenario.scenario.adjustedHours).toBeCloseTo(base.scenario.baselineHours/2);
  expect(within(dialog).getAllByRole('button',{name:/Открыть позицию: Товар/})).toHaveLength(Math.min(20,data.rows.length));
});

it('глобальное обновление сбрасывает сценарий, закупки и локальные фильтры, сохраняя вкладку', async () => {
  const user = userEvent.setup();
  open('/forecast');
  const nav = () => within(screen.getByRole('navigation',{name:'Разделы'}));
  await screen.findByRole('table',{name:'План закупок'});
  await user.selectOptions(screen.getByLabelText('Город'),'0');
  await user.selectOptions(screen.getByLabelText('Группировка'),'category');
  fireEvent.change(screen.getByRole('slider',{name:'Порог предупреждения'}),{target:{value:'0.4'}});
  await user.click(screen.getByRole('button',{name:'Месяц'}));
  await screen.findByRole('heading',{name:'20 июня 2025'});
  fireEvent.change(await screen.findByRole('slider',{name:/Доп. закупка к обычному объёму/}),{target:{value:'20'}});
  await user.type(screen.getByLabelText('Поиск по магазину или товару'),'123');
  await user.selectOptions(screen.getByLabelText('Сортировка закупок'),'risk');
  requests.length=0;
  await user.click(screen.getByRole('button',{name:'Обновить данные'}));
  expect(await screen.findByRole('slider',{name:'Дней до прогноза'})).toHaveValue('7');
  expect(screen.getByLabelText('Город')).toHaveValue('');
  expect(screen.getByLabelText('Группировка')).toHaveValue('product');
  const report=await handle('/report',{}) as import('../src/api/types').Report;
  expect(Number((screen.getByRole('slider',{name:'Порог предупреждения'}) as HTMLInputElement).value)).toBeCloseTo(report.cost.threshold,3);
  expect(await screen.findByRole('slider',{name:/Доп. закупка к обычному объёму/})).toHaveValue('0');
  expect(screen.getByLabelText('Поиск по магазину или товару')).toHaveValue('');
  expect(screen.getByLabelText('Сортировка закупок')).toHaveValue('suggested');
  await waitFor(()=>expect(requests.some(r=>r.includes('/scenario?')&&r.includes('days=7')&&r.includes('group_by=product')&&!r.includes('city='))).toBe(true));
  await user.click(nav().getByRole('link',{name:'Аналитика'}));
  const avail=await screen.findByRole('region',{name:'Наличие на полках'});
  expect(within(avail).getByRole('slider',{name:'Дней до прогноза'})).toHaveValue('7');
  expect(screen.queryByText(/Доп\. закупка: \+/)).not.toBeInTheDocument();
});

it('глобальное обновление очищает URL-фильтры и локальные настройки аналитики', async () => {
  const user=userEvent.setup();
  open('/analytics?store=1&product=100&alerts=1&sort=probability#positions');
  expect(await screen.findByLabelText('Магазин, ID')).toHaveValue('1');
  await user.click(screen.getByRole('button',{name:'Обновить данные'}));
  expect(await screen.findByLabelText('Магазин, ID')).toHaveValue('');
  expect(screen.getByLabelText('Товар, ID')).toHaveValue('');
  expect(screen.getByRole('checkbox',{name:/Только предупреждения/})).not.toBeChecked();
  await user.click(screen.getByRole('link',{name:'Состояние сети'}));
  const avail=await screen.findByRole('region',{name:'Наличие на полках'});
  await user.click(within(avail).getByRole('button',{name:'Выбранный день'}));
  await user.click(within(avail).getByRole('switch',{name:'Учитывать поставку в 06:00'}));
  fireEvent.change(within(avail).getByRole('slider',{name:'Дней до прогноза'}),{target:{value:'30'}});
  await screen.findByRole('heading',{name:'Факт и прогноз на 20 июня 2025'});
  await user.click(screen.getByRole('button',{name:'Обновить данные'}));
  const next=await screen.findByRole('region',{name:'Наличие на полках'});
  expect(await screen.findByRole('heading',{name:'Факт и прогноз на 28 мая 2025'})).toBeVisible();
  expect(within(next).getByRole('slider',{name:'Дней до прогноза'})).toHaveValue('7');
  for(const sw of within(next).getAllByRole('switch')) expect(sw).toHaveAttribute('aria-checked','false');
});

it('сценарные пополнения сохраняются по сети и категориям при навигации и сбрасываются глобальным обновлением', async () => {
  const user = userEvent.setup();
  open('/analytics');
  const getPanel = () => screen.findByRole('region',{name:'Наличие на полках'});
  const supply = (panel: HTMLElement, hour: string) => within(panel).getByRole('spinbutton',{name:'Объём поставки в '+hour});
  const toggle = (panel: HTMLElement, hour: string) => within(panel).getByRole('switch',{name:'Учитывать поставку в '+hour});
  const nav = () => within(screen.getByRole('navigation',{name:'Разделы'}));
  const section = async (label:string) => user.click(screen.getByRole('link',{name:label}));
  let panel = await getPanel();
  const defaultQty = (supply(panel,'06:00') as HTMLInputElement).valueAsNumber;
  const qty = defaultQty === 23 ? 24 : 23;
  fireEvent.change(supply(panel,'06:00'),{target:{value:String(qty)}});
  await user.click(toggle(panel,'06:00'));
  await user.click(within(panel).getByRole('button',{name:/Категория 0\b/}));
  expect(toggle(panel,'06:00')).toHaveAttribute('aria-checked','false');
  fireEvent.change(supply(panel,'12:00'),{target:{value:'12'}});
  await user.click(toggle(panel,'12:00'));
  await user.click(within(panel).getByRole('button',{name:'Сбросить категорию'}));
  expect(supply(panel,'06:00')).toHaveValue(qty);
  expect(toggle(panel,'06:00')).toHaveAttribute('aria-checked','true');
  await section('Магазины');
  await screen.findByRole('table',{name:'Рейтинг · Магазин'});
  await section('Состояние сети');
  panel = await getPanel();
  expect(supply(panel,'06:00')).toHaveValue(qty);
  expect(toggle(panel,'06:00')).toHaveAttribute('aria-checked','true');
  await user.click(nav().getByRole('link',{name:'Прогноз'}));
  await screen.findByRole('table',{name:'План закупок'});
  await user.click(nav().getByRole('link',{name:'Аналитика'}));
  panel = await getPanel();
  expect(supply(panel,'06:00')).toHaveValue(qty);
  expect(toggle(panel,'06:00')).toHaveAttribute('aria-checked','true');
  await user.click(within(panel).getByRole('button',{name:/Категория 0\b/}));
  expect(supply(panel,'12:00')).toHaveValue(12);
  expect(toggle(panel,'12:00')).toHaveAttribute('aria-checked','true');
  await user.click(nav().getByRole('link',{name:'Прогноз'}));
  await screen.findByRole('table',{name:'План закупок'});
  await user.click(screen.getByRole('button',{name:'Обновить данные'}));
  await user.click(nav().getByRole('link',{name:'Аналитика'}));
  panel = await getPanel();
  expect(supply(panel,'06:00')).toHaveValue(defaultQty);
  expect(toggle(panel,'06:00')).toHaveAttribute('aria-checked','false');
  await user.click(within(panel).getByRole('button',{name:/Категория 0\b/}));
  expect(toggle(panel,'12:00')).toHaveAttribute('aria-checked','false');
});

it('совместный сценарий закупки и почасовых поставок показывает отдельные эффекты и резерв при полном покрытии',async()=>{
  const user=userEvent.setup();
  open('/analytics');
  const nav=()=>within(screen.getByRole('navigation',{name:'Разделы'}));
  let avail=await screen.findByRole('region',{name:'Наличие на полках'});
  const supply=(h:string)=>within(avail).getByRole('spinbutton',{name:'Объём поставки в '+h});
  const toggle=(h:string)=>within(avail).getByRole('switch',{name:'Учитывать поставку в '+h});
  const graph=(key:string)=>avail.querySelector('[data-series="'+key+'"]')?.getAttribute('d');
  fireEvent.change(supply('06:00'),{target:{value:'20'}});
  await user.click(toggle('06:00'));
  await waitFor(()=>expect(graph('scenario')).toBeTruthy());
  await user.click(nav().getByRole('link',{name:'Прогноз'}));
  await screen.findByRole('table',{name:'План закупок'});
  const {ordinaryOrderAmount}=await import('../src/features/forecast/procurement');
  const {number}=await import('../src/lib/format');
  const data=await handle('/predictions',{horizon:7,limit:Infinity}) as import('../src/api/types').PredictionPage;
  const ordinary=ordinaryOrderAmount(data.rows.map(r=>({date:r.target_date,city:r.city_id,store:r.store_id,product:r.product_id,risk:r.probability,onset:'',demand:r.demand_forecast,loss:r.lost_demand})));
  fireEvent.change(screen.getByRole('spinbutton',{name:'Дополнительный заказ, норм. ед.'}),{target:{value:String(ordinary)}});
  expect(Number((screen.getByRole('slider',{name:/Доп. закупка к обычному объёму/}) as HTMLInputElement).value)).toBeCloseTo(100,3);
  await user.click(nav().getByRole('link',{name:'Аналитика'}));
  avail=await screen.findByRole('region',{name:'Наличие на полках'});
  await waitFor(()=>expect(graph('purchase')).toBeTruthy());
  expect(graph('supplies')).toBeTruthy();
  expect(graph('supplies')).not.toBe(graph('baseline'));
  expect(graph('purchase')).not.toBe(graph('baseline'));
  const purchasePath=graph('purchase');
  const timedPath=graph('supplies');
  const baseValue=avail.querySelector('.aw-label-base')!.textContent;
  expect(toggle('06:00')).toHaveAttribute('aria-checked','true');
  fireEvent.change(supply('06:00'),{target:{value:'40'}});
  expect(graph('purchase')).toBe(purchasePath);
  expect(graph('supplies')).not.toBe(timedPath);
  expect(avail.querySelector('.aw-label-base')!.textContent).toBe(baseValue);
  const snap=await handle('/analytics',{horizon:7}) as import('../src/api/types').AnalyticsSnapshot;
  const {purchaseBalance}=await import('../src/features/analytics/purchaseScenario');
  const balance=purchaseBalance(snap.summary.demand,snap.summary.lost_demand,100);
  expect(avail.querySelector('.aw-distribution')).toHaveTextContent('резерв сверх спроса: '+number(balance.reserve,2)+' норм. ед.');
  if(balance.coverage===1){
    expect(avail.querySelector('.aw-label-purchase')!.textContent).toBe(avail.querySelector('.aw-label-scenario')!.textContent);
    expect(avail.querySelector('.aw-hour-stats')).toHaveTextContent('поставки 0');
    expect(avail.querySelector('.aw-supply-note .num')??avail.querySelector('.aw-supplies .aw-supply-note')).toHaveTextContent(/резерв/);
  }
  await user.click(within(avail).getByRole('button',{name:'Выбранный день'}));
  expect(graph('purchase')).toBeTruthy();
  expect(graph('supplies')).toBeTruthy();
  const legend=within(avail).getByRole('group',{name:'Линии графика'});
  await user.click(within(legend).getByRole('button',{name:/Только доп. закупка/}));
  expect(graph('purchase')).toBeUndefined();
  expect(graph('scenario')).toBeTruthy();
  await user.click(toggle('06:00'));
  expect(graph('supplies')).toBeUndefined();
});
