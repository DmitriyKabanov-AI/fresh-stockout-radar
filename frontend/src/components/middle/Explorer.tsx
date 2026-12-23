import { Search } from 'lucide-react';
import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { GroupRow } from '../../api/types';
import { useReportData } from '../../app/ReportContext';
import { CsvButton } from '../../features/monitoring/ReportTools';
import { categoryName, cityName, formatDay, number, percent, slotTime } from '../../lib/format';
import { Button, Field, Message, Panel, Skeleton } from '../ui';
import { RankList } from './RankList';
import { GroupDrawer } from '../../features/risks/GroupDrawer';
import { useQueryState } from '../../lib/useQueryState';

const sorts = [
  ['lost_demand', 'Потери спроса'],
  ['mean_risk', 'Средний риск'],
  ['alerts', 'Предупреждения'],
  ['expected_hours', 'Часы без товара'],
  ['median_onset', 'Самое раннее начало'],
] as const;
type Order = (typeof sorts)[number][0];

export function Explorer({
  kind,
  groups,
  filter,
  onSelect,
}: {
  kind: 'stores' | 'products';
  groups: UseQueryResult<GroupRow[]>;
  filter?: number;
  onSelect: (id?: number) => void;
}) {
  const report = useReportData();
  const stores = kind === 'stores';
  const {getNumber,set} = useQueryState();
  const groupParam = stores?'group_store':'group_product';
  const groupId = getNumber(groupParam);
  const title = stores ? 'Магазины' : 'Товары';
  const label = stores ? 'Город' : 'Категория';
  const name = stores ? 'Магазин' : 'Товар';
  const idKey = stores ? 'store_id' : 'product_id';
  const labels = stores ? report.labels.cities : report.labels.categories;
  const options = stores ? report.cities : report.categories;
  const describe = (id: number) => (stores ? cityName(id, labels) : categoryName(id, labels));
  const detail = (row: GroupRow) => describe(stores ? row.city_id : row.first_category_id);
  const [sort, setSort] = useState<Order>('lost_demand');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(20);

  const items = groups.data ?? [];
  const sum = (key: 'pairs' | 'alerts' | 'demand' | 'lost_demand') => items.reduce((v, r) => v + r[key], 0);
  const pairs = sum('pairs');
  const alerts = sum('alerts');
  const loss = sum('lost_demand');
  const demand = sum('demand');
  const risk = items.reduce((n, r) => n + r.mean_risk * r.pairs, 0);
  const rows = items
    .filter((r) => String(r[idKey]).includes(search))
    .sort((a, b) =>
      sort === 'median_onset' ? (a.median_onset ?? 25) - (b.median_onset ?? 25) : b[sort] - a[sort],
    );
  const change = (id?: number) => {
    setSearch('');
    setLimit(20);
    onSelect(id === filter ? undefined : id);
  };

  function csv() {
    return [
      [
        name,
        label,
        'Позиций',
        'Факт дефицита (' + report.asof + ')',
        'Предупреждения',
        'Средний риск',
        'Начало дефицита',
        'Часов без товара',
        'Прогноз спроса',
        'Потери спроса',
        'Доля потерь',
      ],
      ...rows.map((r) => [
        r[idKey],
        detail(r),
        r.pairs,
        r.observed_stockouts,
        r.alerts,
        r.mean_risk,
        r.median_onset == null ? null : slotTime(r.median_onset),
        r.expected_hours,
        r.demand,
        r.lost_demand,
        r.demand ? r.lost_demand / r.demand : null,
      ]),
    ];
  }

  return (
    <>
      <Panel title={title} note={'Факт и прогноз на ' + formatDay(report.target_date)}
        action={<Field label={label} className="explorer-select">
          <select className="field" value={filter ?? ''} onChange={e=>change(e.target.value===''?undefined:Number(e.target.value))}>
            <option value="">{stores?'Все города':'Все категории'}</option>
            {[...new Set([...options,...(filter===undefined?[]:[filter])])].map(id=><option key={id} value={id}>{describe(id)}</option>)}
          </select>
        </Field>}>
        {groups.error ? <Message title="Прогноз не загрузился">{groups.error.message}</Message>
          : !groups.data || groups.isPlaceholderData ? <Skeleton className="h-24"/>
          : <dl className="aw-inline-metrics num">
            <div><dt>{stores?'Магазинов':'Товаров'}</dt><dd>{number(items.length)}</dd><small>{number(pairs)} позиций</small></div>
            <div><dt>Предупреждения</dt><dd>{number(alerts)}</dd><small>от {percent(report.cost.threshold,1)}</small></div>
            <div><dt>Средний риск</dt><dd>{pairs?percent(risk/pairs,1):'—'}</dd><small>По всем позициям</small></div>
            <div><dt>Ожидаемые потери</dt><dd>{number(loss,2)}</dd><small>{demand?percent(loss/demand,1)+' спроса':'Нет прогноза спроса'}</small></div>
          </dl>}
      </Panel>
      <div className="space-y-3" aria-busy={groups.isFetching}>
        {groups.data && !groups.error && (
          <Panel
            title={stores ? 'Прогноз по магазинам' : 'Прогноз по товарам'}
            note={'Сортируйте по нужной метрике. Нажмите на название для детализации.'}
            action={
              <div className="rank-tools">
                <label>
                  <Search size={15} aria-hidden />
                  <input
                    aria-label="Поиск по ID"
                    inputMode="numeric"
                    className="field"
                    placeholder="Поиск по ID"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value.replace(/\D/g, ''));
                      setLimit(20);
                    }}
                  />
                </label>
                <select
                  className="field"
                  aria-label="Сортировка рейтинга"
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value as Order);
                    setLimit(20);
                  }}
                >
                  {sorts.map(([k, text]) => (
                    <option value={k} key={k}>
                      {text}
                    </option>
                  ))}
                </select>
                {!groups.isPlaceholderData && rows.length > 0 && (
                  <CsvButton
                    rows={csv}
                    name={kind + '-' + report.target_date}
                    label="Скачать рейтинг в CSV"
                  />
                )}
              </div>
            }
          >
            {groups.isPlaceholderData ? (
              <Skeleton className="h-72" />
            ) : !rows.length ? (
              <Message
                title="Нет подходящих позиций"
                action={<Button onClick={() => change(undefined)}>Сбросить фильтры</Button>}
              />
            ) : (
              <>
                <RankList rows={rows} limit={limit} idKey={idKey} name={name} detail={detail} />
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
                  <span>
                    Показано {number(Math.min(rows.length, limit))} из {number(rows.length)}
                  </span>
                  {rows.length > limit && <Button onClick={() => setLimit(limit + 40)}>Показать ещё</Button>}
                </div>
              </>
            )}
          </Panel>
        )}
      </div>
      {groupId !== undefined && <GroupDrawer key={kind+groupId} report={report} kind={kind} id={groupId} filter={filter} onClose={()=>set({[groupParam]:undefined})}/>}
    </>
  );
}
