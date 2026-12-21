import { usePredictions } from '../api/client';
import type { PredictionQuery, SortKey } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { Button, Message, PageTitle, Panel, Skeleton } from '../components/ui';
import { PairDrawer } from '../features/risks/PairDrawer';
import { RiskFilters } from '../features/risks/RiskFilters';
import { RiskTable } from '../features/risks/RiskTable';
import { formatDay, number, percent } from '../lib/format';
import { useQueryState } from '../lib/useQueryState';

const SIZE = 25;
const SORTS: SortKey[] = ['lost_demand', 'probability', 'expected_hours', 'demand_forecast', 'onset_slot', 'oos_today'];

export default function Risks() {
  const report = useReportData();
  const { params, getNumber, set, reset } = useQueryState();
  const sort = SORTS.find((s) => s === params.get('sort')) ?? 'lost_demand';
  const descending = params.get('order') !== 'asc';
  const page = Math.max(0, Math.trunc(getNumber('page') ?? 0));
  const slot = getNumber('before_slot');
  const query: PredictionQuery = {
    city: getNumber('city'),
    category: getNumber('category'),
    store: getNumber('store'),
    product: getNumber('product'),
    min_risk: Math.min(1, Math.max(0, getNumber('risk') ?? 0)) || undefined,
    alerts_only: params.get('alerts') === '1',
    observed_only: params.get('observed') === '1',
    before_slot: slot !== undefined && report.day_curve[slot] ? slot : undefined,
    sort,
    descending,
    limit: SIZE,
    offset: page * SIZE,
  };
  const { data, error, isPlaceholderData } = usePredictions(report.run_id, query);
  const pages = data ? Math.ceil(data.total / SIZE) : 0;
  const pick = params.get('pair')?.split('-').map(Number);
  const onSort = (key: SortKey) =>
    set(
      key === sort
        ? { order: descending ? 'asc' : undefined, page: undefined }
        : { sort: key, order: key === 'onset_slot' ? 'asc' : undefined, page: undefined },
    );
  return (
    <>
      <PageTitle level={2} title="Позиции и предупреждения">
        Поставка {formatDay(report.target_date)} · Откройте позицию, чтобы увидеть причины риска и историю
        продаж.
      </PageTitle>
      <div className="space-y-3">
        <Panel>
          <RiskFilters
            report={report}
            query={query}
            onReset={reset}
            onChange={(patch) => set({ ...patch, page: undefined })}
          />
          {data && !error && <dl className={'aw-inline-metrics aw-queue-metrics num '+(isPlaceholderData?'opacity-60':'')} aria-live="polite" aria-busy={isPlaceholderData}>
            <div><dt>В выборке</dt><dd>{number(data.total)}</dd><small>из {number(report.summary.pairs)} позиций</small></div>
            <div><dt>Предупреждения</dt><dd>{number(data.alerts)}</dd><small>от {percent(report.cost.threshold,1)}</small></div>
            <div><dt>Факт дефицита</dt><dd>{number(data.observed_stockouts)}</dd><small>За {formatDay(report.asof)}</small></div>
            <div><dt>Потери спроса</dt><dd>{number(data.lost_demand,2)}</dd><small>Норм. ед.</small></div>
          </dl>}
        </Panel>
        <Panel
          title="Позиции к проверке"
          action={
            data && data.rows.length > 0 ? (
              <span className="pill num">
                {number(page * SIZE + 1)}–{number(page * SIZE + data.rows.length)} из {number(data.total)}
              </span>
            ) : undefined
          }
        >
          {error ? (
            <Message title="Очередь не загрузилась">{error.message}</Message>
          ) : !data ? (
            <Skeleton className="h-[32rem]" />
          ) : !data.rows.length ? (
            <Message
              title="Под фильтры ничего не подходит"
              action={<Button onClick={reset}>Сбросить фильтры</Button>}
            >
              Снизьте порог риска или уберите номер магазина и товара.
            </Message>
          ) : (
            <>
              <RiskTable
                rows={data.rows}
                report={report}
                sort={sort}
                descending={descending}
                onSort={onSort}
                dim={isPlaceholderData}
                onOpen={(r) => set({ pair: `${r.store_id}-${r.product_id}` })}
              />
              <nav
                aria-label="Страницы"
                className="mt-4 flex flex-wrap items-center justify-end gap-2 text-sm"
              >
                <Button disabled={page === 0} onClick={() => set({ page: page - 1 || undefined })}>
                  Назад
                </Button>
                <span className="num">
                  {page + 1} из {pages}
                </span>
                <Button disabled={page + 1 >= pages} onClick={() => set({ page: page + 1 })}>
                  Вперёд
                </Button>
              </nav>
            </>
          )}
        </Panel>
      </div>
      <PairDrawer
        report={report}
        store={pick?.[0]}
        product={pick?.[1]}
        onClose={() => set({ pair: undefined })}
      />
    </>
  );
}
