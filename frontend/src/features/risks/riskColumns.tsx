import { Link } from 'react-router-dom';
import type { RiskItem } from '@/api/adapters';
import type { Column } from '@/components/DataTable';
import { ProbabilityBar } from '@/components/ProbabilityBar';
import { RiskBadge } from '@/components/RiskBadge';
import { fmt, label } from '@/lib/format';

export const productPath = (r: Pick<RiskItem, 'storeId' | 'productId'>) =>
  `/stores/${r.storeId}/products/${r.productId}`;

type Key = 'level' | 'store' | 'product' | 'city' | 'category' | 'prob' | 'hours' | 'lost' | 'demand';

/** Single source of column definitions for every risk table in the app. */
export function riskColumns(
  pStar: number,
  keys: Key[] = ['level', 'store', 'product', 'city', 'category', 'prob', 'hours', 'lost', 'demand'],
): Column<RiskItem>[] {
  const all: Record<Key, Column<RiskItem>> = {
    level: {
      key: 'level',
      header: 'Risk',
      hideBelow: 'sm',
      cell: (r) => <RiskBadge prob={r.prob} pStar={pStar} showValue={false} />,
    },
    store: {
      key: 'store',
      header: 'Store',
      cell: (r) => (
        <Link
          to={`/stores/${r.storeId}`}
          onClick={(e) => e.stopPropagation()}
          className="font-medium hover:text-accent hover:underline"
        >
          {label.store(r.storeId)}
        </Link>
      ),
    },
    product: {
      key: 'product',
      header: 'Product',
      cell: (r) => (
        <Link
          to={productPath(r)}
          onClick={(e) => e.stopPropagation()}
          className="hover:text-accent hover:underline"
        >
          {label.product(r.productId)}
        </Link>
      ),
    },
    city: {
      key: 'city',
      header: 'City',
      cell: (r) => <span className="text-muted">{label.city(r.cityId)}</span>,
      hideBelow: 'md',
    },
    category: {
      key: 'category',
      header: 'Category',
      cell: (r) => <span className="text-muted">{label.category(r.categoryId)}</span>,
      hideBelow: 'lg',
    },
    prob: {
      key: 'prob',
      header: 'Probability',
      sortKey: 'probability',
      cell: (r) => <ProbabilityBar prob={r.prob} pStar={pStar} className="min-w-[120px]" />,
    },
    hours: {
      key: 'hours',
      header: 'Exp. hours',
      sortKey: 'expected_hours',
      align: 'right',
      cell: (r) => fmt.dec1(r.expectedHours),
      hideBelow: 'sm',
    },
    lost: {
      key: 'lost',
      header: 'Lost demand',
      sortKey: 'lost_demand',
      align: 'right',
      cell: (r) => fmt.dec2(r.lostDemand),
    },
    demand: {
      key: 'demand',
      header: 'Demand fcst',
      sortKey: 'demand_forecast',
      align: 'right',
      cell: (r) => fmt.dec2(r.demandForecast),
      hideBelow: 'lg',
    },
  };
  return keys.map((k) => all[k]);
}

export const rowLabel = (r: RiskItem) =>
  `${label.store(r.storeId)}, ${label.product(r.productId)}, ${fmt.pct(r.prob)} stockout probability. Open details.`;
