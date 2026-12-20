import type { PredictionRow, Report, SortKey } from '../../api/types';
import { RiskTag } from '../../components/ui';
import { categoryName, cityName, number, slotTime } from '../../lib/format';

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'probability', label: 'Риск' }, { key: 'onset_slot', label: 'Закончится около' },
  { key: 'expected_hours', label: 'Часов без товара' }, { key: 'lost_demand', label: 'Потери спроса' },
  { key: 'demand_forecast', label: 'Прогноз спроса' },
];

export function RiskTable({ rows, report, sort, descending, onSort, onOpen, dim }: {
  rows: PredictionRow[]; report: Report; sort?: SortKey; descending?: boolean;
  onSort?: (key: SortKey) => void; onOpen: (r: PredictionRow) => void; dim?: boolean;
}) {
  return (
    <div className={`overflow-x-auto transition-opacity duration-200 ${dim ? 'opacity-55' : ''}`}>
      <table aria-busy={!!dim} className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="border-b border-line">
            <th className="th">Магазин и товар</th>
            {COLUMNS.map((c) => (
              <th key={c.key} className="th text-right" aria-sort={sort === c.key ? (descending ? 'descending' : 'ascending') : undefined}>
                {onSort ? (
                  <button type="button" onClick={() => onSort(c.key)}
                    className={`inline-flex items-center gap-1 rounded transition-colors duration-200 hover:text-ink ${sort === c.key ? 'text-ink' : ''}`}>
                    {c.label}
                    <svg viewBox="0 0 10 10" aria-hidden className={`size-2 transition duration-200 ${sort === c.key ? '' : 'opacity-30'} ${sort === c.key && !descending ? 'rotate-180' : ''}`}>
                      <path d="M1 2h8L5 9Z" fill="currentColor" />
                    </svg>
                  </button>
                ) : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.store_id}-${r.product_id}`} onClick={() => onOpen(r)}
              className="cursor-pointer border-b border-line/60 transition-colors duration-200 hover:bg-sunken">
              <td className="td">
                <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(r); }} className="rounded text-left font-medium text-leaf hover:underline">
                  Магазин {r.store_id}, товар {r.product_id}
                </button>
                <div className="text-[13px] text-muted">
                  {cityName(r.city_id, report.labels.cities)}, {categoryName(r.first_category_id, report.labels.categories).toLowerCase()}
                </div>
              </td>
              <td className="td text-right"><RiskTag value={r.probability} threshold={report.cost.threshold} /></td>
              <td className="td num text-right">{slotTime(r.onset_slot)}</td>
              <td className="td num text-right">{number(r.expected_hours, 1)}</td>
              <td className="td num text-right font-semibold">{number(r.lost_demand, 3)}</td>
              <td className="td num text-right">{number(r.demand_forecast, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
