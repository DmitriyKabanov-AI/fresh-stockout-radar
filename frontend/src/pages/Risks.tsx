import { usePredictions } from '../api/client';
import type { PredictionQuery, SortKey } from '../api/types';
import { useReportData } from '../app/ReportContext';
import { Button, Message, PageTitle, Panel, Skeleton } from '../components/ui';
import { PairDrawer } from '../features/risks/PairDrawer';
import { RiskFilters } from '../features/risks/RiskFilters';
import { RiskTable } from '../features/risks/RiskTable';
import { formatDay, number, plural } from '../lib/format';
import { useQueryState } from '../lib/useQueryState';

const SIZE = 25;
const SORTS: SortKey[] = ['lost_demand', 'probability', 'expected_hours', 'demand_forecast', 'onset_slot'];

export default function Risks() {
  const report = useReportData();
  const { params, getNumber, set, reset } = useQueryState();
  const sort = SORTS.find((s) => s === params.get('sort')) ?? 'lost_demand';
  const descending = params.get('order') !== 'asc';
  const page = Math.max(0, Math.trunc(getNumber('page') ?? 0));
  const query: PredictionQuery = {
    city: getNumber('city'), category: getNumber('category'), store: getNumber('store'), product: getNumber('product'),
    min_risk: Math.min(1, Math.max(0, getNumber('risk') ?? 0)) || undefined, alerts_only: params.get('alerts') === '1',
    sort, descending, limit: SIZE, offset: page * SIZE,
  };
  const { data, error, isPlaceholderData } = usePredictions(report.run_id, query);
  const pages = data ? Math.ceil(data.total / SIZE) : 0;
  const pick = params.get('pair')?.split('-').map(Number);
  const onSort = (key: SortKey) => set(key === sort
    ? { order: descending ? 'asc' : undefined, page: undefined }
    : { sort: key, order: key === 'onset_slot' ? 'asc' : undefined, page: undefined });
  return (
    <>
      <PageTitle title="Очередь заказов">
        Что дозаказать к поставке {formatDay(report.target_date)}. Строка открывает карточку с причинами и историей.
      </PageTitle>
      <Panel>
        <RiskFilters report={report} query={query} onReset={reset} onChange={(patch) => set({ ...patch, page: undefined })} />
        <div className="mt-6">
          {error ? <Message title="Очередь не загрузилась">{error.message}</Message>
            : !data ? <Skeleton className="h-[32rem]" />
            : !data.rows.length ? (
              <Message title="Под фильтры ничего не подходит" action={<Button onClick={reset}>Сбросить фильтры</Button>}>Снизьте порог риска или уберите номер магазина и товара.</Message>
            ) : (
              <>
                <p aria-live="polite" className="num mb-2 text-sm text-muted">
                  {number(data.total)} {plural(data.total, 'позиция', 'позиции', 'позиций')}, выше порога {number(data.alerts)}, потери спроса {number(data.lost_demand, 2)}
                </p>
                <RiskTable rows={data.rows} report={report} sort={sort} descending={descending} onSort={onSort} dim={isPlaceholderData}
                  onOpen={(r) => set({ pair: `${r.store_id}-${r.product_id}` })} />
                <nav aria-label="Страницы" className="mt-4 flex items-center justify-end gap-3 text-sm">
                  <Button disabled={page === 0} onClick={() => set({ page: page - 1 || undefined })}>Назад</Button>
                  <span className="num">{page + 1} из {pages}</span>
                  <Button disabled={page + 1 >= pages} onClick={() => set({ page: page + 1 })}>Вперёд</Button>
                </nav>
              </>
            )}
        </div>
      </Panel>
      <PairDrawer report={report} store={pick?.[0]} product={pick?.[1]} onClose={() => set({ pair: undefined })} />
    </>
  );
}
