import { Link } from 'react-router-dom';
import type { GroupRow } from '../../api/types';
import { number, percent, slotTime } from '../../lib/format';

/** Рейтинг магазинов или товаров. Полоса — потери спроса относительно первого места. */
export function RankList({ rows, idKey, name, detail, limit }: {
  rows: GroupRow[]; idKey: 'store_id' | 'product_id'; name: string; detail: (r: GroupRow) => string; limit?: number;
}) {
  const max = Math.max(...rows.map((r) => r.lost_demand), 1e-9);
  const param = idKey === 'store_id' ? 'store' : 'product';
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] text-sm">
        <thead><tr className="border-b border-line">
          <th className="th">{name}</th><th className="th text-right">Под риском</th>
          <th className="th text-right">Средний риск</th><th className="th text-right">Обычно пусто с</th>
          <th className="th w-[34%]">Ожидаемые потери спроса</th>
        </tr></thead>
        <tbody>
          {rows.slice(0, limit).map((r) => (
            <tr key={r[idKey]} className="border-b border-line/60 transition-colors duration-200 hover:bg-sunken">
              <td className="td">
                <Link to={`/risks?${param}=${r[idKey]}`} className="rounded font-medium text-leaf hover:underline">{name} {r[idKey]}</Link>
                <div className="text-[13px] text-muted">{detail(r)}</div>
              </td>
              <td className="td num text-right">{r.alerts} из {r.pairs}</td>
              <td className="td num text-right">{percent(r.mean_risk)}</td>
              <td className="td num text-right">{r.median_onset === null ? '—' : slotTime(r.median_onset)}</td>
              <td className="td">
                <div className="flex items-center gap-3">
                  <div className="h-2.5 flex-1"><div className="h-full rounded-r-[4px] transition-[width] duration-300"
                    style={{ width: `${(r.lost_demand / max) * 100}%`, background: 'var(--s4)' }} /></div>
                  <span className="num w-24 text-right">{number(r.lost_demand, 2)} <span className="text-muted">({percent(r.demand ? r.lost_demand / r.demand : 0, 1)})</span></span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
