import { ArrowUpRight } from 'lucide-react';
import type { PredictionRow, Report } from '../../api/types';
import { categoryName, cityName, number } from '../../lib/format';
import type { StoreSelection } from './StoreDrawer';

export function ObservedTable({ rows, report, onOpen }: {
  rows: PredictionRow[];
  report: Report;
  onOpen: (store: StoreSelection) => void;
}) {
  // API сортирует весь срез до пагинации; максимум десять позиций с фактом дефицита.
  const leaders = rows.filter(r => (r.oos_today ?? 0) > 0).slice(0, 10);
  return leaders.length ? <table className="observed-table ledger num" role="table" aria-label="Топ-10 позиций по длительности дефицита">
    <thead role="rowgroup">
      <tr role="row">
        <th scope="col">Магазин</th>
        <th scope="col">Город</th>
        <th scope="col">Товар</th>
        <th scope="col">Категория</th>
        <th scope="col" aria-sort="descending">Без товара, ч</th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      {leaders.map((r, i) => <tr key={r.store_id + '-' + r.product_id} role="row">
        <td role="cell">
          <div className="observed-store">
            <span className="observed-rank" aria-label={'Место ' + (i + 1)}>{i + 1}</span>
            <button type="button" onClick={() => onOpen(r)} className="observed-store-link">
              Магазин {r.store_id} <ArrowUpRight size={15} aria-hidden/>
            </button>
          </div>
        </td>
        <td role="cell" data-label="Город">{cityName(r.city_id, report.labels.cities)}</td>
        <td role="cell" data-label="Товар">Товар {r.product_id}</td>
        <td role="cell" data-label="Категория">{categoryName(r.first_category_id, report.labels.categories)}</td>
        <td role="cell" data-label="Без товара, ч">
          <div className="observed-hours"><strong>{number(r.oos_today)} ч</strong>
            <span className="observed-hours-track" aria-hidden><i style={{width: Math.min(100, (r.oos_today ?? 0) / 16 * 100) + '%'}}/></span>
          </div>
        </td>
      </tr>)}
    </tbody>
  </table> : <p className="text-muted text-sm">За выбранную дату дефицит не зафиксирован.</p>;
}
