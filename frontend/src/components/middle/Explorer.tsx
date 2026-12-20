import { BellRing, Boxes, ChartNoAxesCombined, Search, Store, TrendingDown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { UseQueryResult } from '@tanstack/react-query';
import type { Eda, GroupRow } from '../../api/types';
import { useReportData } from '../../app/ReportContext';
import { CsvButton } from '../../features/monitoring/ReportTools';
import { CategoryBars } from '../../features/products/CategoryBars';
import { CityHeatmap } from '../../features/stores/CityHeatmap';
import { categoryName, cityName, formatDay, number, percent, slotTime } from '../../lib/format';
import { Button, Field, Message, PageTitle, Panel, Skeleton, Stats } from '../ui';
import { RankList } from './RankList';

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
  eda,
  filter,
  onSelect,
}: {
  kind: 'stores' | 'products';
  groups: UseQueryResult<GroupRow[]>;
  eda: UseQueryResult<Eda>;
  filter?: number;
  onSelect: (id?: number) => void;
}) {
  const report = useReportData();
  const stores = kind === 'stores';
  const title = stores ? 'Магазины' : 'Товары';
  const label = stores ? 'Город' : 'Категория';
  const name = stores ? 'Магазин' : 'Товар';
  const idKey = stores ? 'store_id' : 'product_id';
  const param = stores ? 'store' : 'product';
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
  const top = [...items].sort((a, b) => b.mean_risk - a.mean_risk).slice(0, 5);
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
        'Факт дефицита (последний день)',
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
      <PageTitle level={2}
        title={title}
        action={
          <Field label={label} className="explorer-select">
            <select
              className="field"
              value={filter ?? ''}
              onChange={(e) => change(e.target.value === '' ? undefined : Number(e.target.value))}
            >
              <option value="">{stores ? 'Все города' : 'Все категории'}</option>
              {[...new Set([...options, ...(filter === undefined ? [] : [filter])])].map((id) => (
                <option key={id} value={id}>
                  {describe(id)}
                </option>
              ))}
            </select>
          </Field>
        }
      >
        Прогноз на {formatDay(report.target_date)} ·{' '}
        {filter === undefined ? (stores ? 'Все города' : 'Все категории') : describe(filter)}
      </PageTitle>
      <div className="space-y-5" aria-busy={groups.isFetching}>
        {groups.error ? (
          <Message title="Прогноз не загрузился">{groups.error.message}</Message>
        ) : !groups.data || groups.isPlaceholderData ? (
          <Skeleton className="h-32" />
        ) : (
          <Stats
            items={[
              [
                stores ? 'Магазинов' : 'Товаров',
                number(items.length),
                'Позиций в прогнозе · ' + number(pairs),
                stores ? Store : Boxes,
                'mint',
              ],
              [
                'Предупреждения',
                number(alerts),
                'Риск от ' + percent(report.cost.threshold, 1),
                BellRing,
                'amber',
              ],
              [
                'Средний риск',
                pairs ? percent(risk / pairs, 1) : '—',
                'По всем позициям',
                ChartNoAxesCombined,
                'sky',
              ],
              [
                'Потери спроса',
                number(loss, 2),
                demand ? percent(loss / demand, 1) + ' прогноза спроса' : 'Нет прогноза спроса',
                TrendingDown,
                'rose',
              ],
            ]}
          />
        )}
        <div className="analysis-grid">
          <Panel
            title={stores ? 'Пустые полки по городам и часам' : 'Дни с дефицитом по категориям'}
            note={
              stores
                ? 'Доля пустых полок по часам от поставки в 06:00. Нажмите на ячейку, чтобы выбрать город.'
                : 'Вся история с 06:00 до 22:00. Нажмите на полосу, чтобы выбрать категорию.'
            }
            action={<span className="pill purple">История</span>}
          >
            {eda.error ? (
              <Message title="История не загрузилась">{eda.error.message}</Message>
            ) : !eda.data ? (
              <Skeleton className="h-64" />
            ) : stores ? (
              <div className="heat-scroll">
                <CityHeatmap eda={eda.data} labels={labels} selected={filter} onSelect={change} />
              </div>
            ) : (
              <CategoryBars eda={eda.data} labels={labels} selected={filter} onSelect={change} />
            )}
          </Panel>
          <Panel
            title="Топ-5 по риску"
            note={stores ? 'Средний риск по товарам' : 'Средний риск по магазинам'}
            action={<span className="pill mint">Прогноз</span>}
          >
            {groups.error ? (
              <p>Прогноз недоступен</p>
            ) : !groups.data || groups.isPlaceholderData ? (
              <Skeleton className="h-64" />
            ) : top.length === 0 ? (
              <p>Нет позиций в выборке</p>
            ) : (
              <ol className="leaders num">
                {top.map((r, i) => (
                  <li key={r[idKey]}>
                    <Link to={'/analytics?' + param + '=' + r[idKey] + (filter == null ? '' : '&' + (stores ? 'city' : 'category') + '=' + filter) + '#positions'}>
                      <span>{i + 1}</span>
                      <div>
                        <b>
                          {name} {r[idKey]}
                        </b>
                        <small>{detail(r)}</small>
                      </div>
                      <strong>{percent(r.mean_risk, 1)}</strong>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
        {groups.data && !groups.error && (
          <Panel
            title={stores ? 'Прогноз по магазинам' : 'Прогноз по товарам'}
            note="Факт относится к последнему дню данных, прогноз — к следующему циклу. Нажмите на название для детализации."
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
                <RankList rows={rows} limit={limit} idKey={idKey} name={name} detail={detail} filter={filter} />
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
    </>
  );
}
