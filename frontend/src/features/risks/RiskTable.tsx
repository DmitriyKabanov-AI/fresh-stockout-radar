import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from 'lucide-react';
import type { PredictionRow, Report, SortKey } from '../../api/types';
import { RiskTag } from '../../components/ui';
import { categoryName, cityName, formatDay, number, slotTime } from '../../lib/format';

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'oos_today', label: 'Факт · ч' },
  { key: 'probability', label: 'Риск' },
  { key: 'onset_slot', label: 'Начало' },
  { key: 'expected_hours', label: 'Часов без товара' },
  { key: 'lost_demand', label: 'Потери спроса' },
  { key: 'demand_forecast', label: 'Прогноз спроса' },
];

export function RiskTable({
  rows,
  report,
  sort,
  descending,
  onSort,
  onOpen,
  dim,
}: {
  rows: PredictionRow[];
  report: Report;
  sort?: SortKey;
  descending?: boolean;
  onSort?: (key: SortKey) => void;
  onOpen: (r: PredictionRow) => void;
  dim?: boolean;
}) {
  const max = Math.max(...rows.map((r) => r.lost_demand), 1e-9);
  return (
    <div className={dim ? 'opacity-55' : ''}>
      <table
        aria-label="Прогноз по позициям"
        aria-busy={!!dim}
        className="ledger risk-table num"
        role="table"
      >
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col">Магазин и товар</th>
            {COLUMNS.map((c) => {
              const Icon = sort !== c.key ? ArrowUpDown : descending ? ArrowDown : ArrowUp;
              return (
                <th
                  scope="col"
                  key={c.key}
                  aria-sort={sort === c.key ? (descending ? 'descending' : 'ascending') : undefined}
                >
                  {onSort ? (
                    <button type="button" onClick={() => onSort(c.key)}>
                      {c.label}
                      <Icon size={13} aria-hidden />
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
            <th aria-hidden />
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((r) => (
            <tr key={r.store_id + '-' + r.product_id} onClick={() => onOpen(r)} role="row">
              <td role="cell">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(r);
                  }}
                >
                  Магазин {r.store_id}, товар {r.product_id}
                </button>
                <small>
                  {cityName(r.city_id, report.labels.cities)} ·{' '}
                  {categoryName(r.first_category_id, report.labels.categories)}
                </small>
              </td>
              <td role="cell" data-label="Факт · ч" title={"Часы без товара " + formatDay(report.asof)} className={(r.oos_today ?? 0) > 0 ? "text-beet font-semibold" : ""}>{number(r.oos_today)}</td>
              <td role="cell" data-label="Риск">
                <RiskTag value={r.probability} threshold={report.cost.threshold} />
              </td>
              <td role="cell" data-label="Начало">
                {slotTime(r.onset_slot)}
                {r.onset_slot >= 18 && <sup> +1</sup>}
              </td>
              <td role="cell" data-label="Часов без товара">
                {number(r.expected_hours, 1)}
              </td>
              <td role="cell" data-label="Потери спроса">
                <b>{number(r.lost_demand, 3)}</b>
                <div className="loss-track">
                  <i style={{ width: (r.lost_demand / max) * 100 + '%' }} />
                </div>
              </td>
              <td role="cell" data-label="Прогноз спроса">
                {number(r.demand_forecast, 2)}
              </td>
              <td aria-hidden>
                <ChevronRight size={16} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
