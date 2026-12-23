import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import type { GroupRow } from '../../api/types';
import { number, percent, slotTime } from '../../lib/format';

export function RankList({
  rows,
  idKey,
  name,
  detail,
  limit,
}: {
  rows: GroupRow[];
  idKey: 'store_id' | 'product_id';
  name: string;
  detail: (r: GroupRow) => string;
  limit?: number;
}) {
  const max = Math.max(...rows.map((r) => r.lost_demand), 1e-9);
  const location = useLocation();
  const param = idKey === 'store_id' ? 'group_store' : 'group_product';
  const groupLink = (id: number) => {
    const params = new URLSearchParams(location.search);
    params.delete('group_store'); params.delete('group_product');
    params.set(param, String(id));
    return {pathname: location.pathname, search: params.toString(), hash: idKey === 'store_id' ? '#store-analytics' : '#product-analytics'};
  };
  return (
    <table className="ledger ranking num" aria-label={'Рейтинг · ' + name} role="table">
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col">{name}</th>
          <th scope="col" title="Фактический дефицит в прогнозном цикле выбранного дня">Факт дефицита</th><th scope="col">Предупреждения</th>
          <th scope="col">Средний риск</th>
          <th scope="col" title="Медиана времени начала среди предупреждений">
            Начало дефицита
          </th>
          <th scope="col">Часов без товара</th>
          <th scope="col">Потери спроса</th>
          <th scope="col">Доля потерь</th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.slice(0, limit).map((r) => (
          <tr role="row" key={r[idKey]}>
            <td role="cell">
              <Link to={groupLink(r[idKey]!)}>
                {name} {r[idKey]} <ArrowUpRight className="inline" size={14} aria-hidden />
              </Link>
              <small>{detail(r)}</small>
            </td>
            <td role="cell" data-label="Факт дефицита">{r.observed_stockouts == null ? "—" : number(r.observed_stockouts) + " из " + number(r.observed_pairs ?? r.pairs)}</td>
            <td role="cell" data-label="Предупреждения">
              {number(r.alerts)} из {number(r.pairs)}
            </td>
            <td role="cell" data-label="Средний риск">
              {percent(r.mean_risk, 1)}
            </td>
            <td role="cell" data-label="Начало дефицита">
              {r.median_onset === null ? '—' : slotTime(r.median_onset)}
            </td>
            <td role="cell" data-label="Часов без товара">
              {number(r.expected_hours, 1)}
            </td>
            <td role="cell" data-label="Потери спроса">
              <b>{number(r.lost_demand, 2)}</b>
              <div className="loss-track">
                <i style={{ width: (r.lost_demand / max) * 100 + '%' }} />
              </div>
            </td>
            <td role="cell" data-label="Доля потерь">
              {r.demand ? percent(r.lost_demand / r.demand, 1) : '—'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
