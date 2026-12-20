import type { Eda } from '../../api/types';
import { categoryName, number, percent } from '../../lib/format';

export function CategoryBars({
  eda,
  labels,
  selected,
  onSelect,
}: {
  eda: Eda;
  labels: Record<string, string>;
  selected?: number;
  onSelect: (id: number) => void;
}) {
  const rows = [...eda.profile.categories].sort((a, b) => b.oos_rate - a.oos_rate);
  return (
    <div className="category-list num" role="group" aria-label="Дефицит по категориям">
      {rows.map(({ first_category_id: id, oos_rate: rate, rows: count }) => (
        <button
          key={id}
          type="button"
          aria-pressed={selected === id}
          onClick={() => onSelect(id)}
          title={categoryName(id, labels) + ' · ' + number(count) + ' наблюдений'}
        >
          <span>{categoryName(id, labels)}</span>
          <span className="category-scale">
            <i style={{ width: rate * 100 + '%' }} />
          </span>
          <b>{percent(rate, 1)}</b>
        </button>
      ))}
    </div>
  );
}
