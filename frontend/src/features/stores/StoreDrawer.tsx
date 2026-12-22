import { ArrowUpRight, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePredictions } from '../../api/client';
import type { PredictionRow, Report } from '../../api/types';
import { Button, Drawer, Facts, Message, RiskTag, Skeleton, buttonClass } from '../../components/ui';
import { categoryName, cityName, formatFull, number } from '../../lib/format';

export type StoreSelection = Pick<PredictionRow, 'store_id' | 'city_id'>;

/** Карточка всего магазина, а не только пары, выбранной в топе. */
export function StoreDrawer({ report, selected, onClose }: {
  report: Report;
  selected?: StoreSelection;
  onClose: () => void;
}) {
  const query = usePredictions(selected ? report.run_id : undefined, {
    store: selected?.store_id, sort: 'oos_today', descending: true, limit: 1,
  });
  const data = !query.isPlaceholderData && query.data?.run_id === report.run_id ? query.data : undefined;
  // Агрегаты выше относятся ко всему магазину, а список — только к дефицитам.
  // Фильтруем и сортируем на сервере до ограничения топ-10.
  const products = usePredictions(selected ? report.run_id : undefined, {
    store: selected?.store_id, observed_only: true, sort: 'probability', descending: true, limit: 10,
  });
  const productData = !products.isPlaceholderData && products.data?.run_id === report.run_id ? products.data : undefined;
  const rows = productData?.rows ?? [];

  return <Drawer open={!!selected} onClose={onClose} title={'Карточка магазина ' + selected?.store_id}>
    {selected && <>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-3xl leading-tight">Магазин {selected.store_id}</h2>
          <p className="mt-1 text-sm text-muted">{cityName(selected.city_id, report.labels.cities)}</p>
        </div>
        <Button onClick={onClose} aria-label="Закрыть карточку магазина" icon><X size={18}/></Button>
      </div>
      {query.error ? <div className="mt-6"><Message title="Карточка магазина не загрузилась" action={
        <Button onClick={() => query.refetch()}>Повторить</Button>
      }>{query.error.message}</Message></div> : !data ? <div role="status" aria-label="Загрузка карточки магазина" className="mt-6 space-y-3">
        <Skeleton className="h-28"/><Skeleton className="h-40"/>
      </div> : <div className="mt-6 space-y-6">
        <section>
          <h3 className="mb-3 text-xl">Факт за {formatFull(report.asof)}</h3>
          <Facts className="grid-cols-2 sm:grid-cols-3" items={[
            ['Позиций с известным фактом', number(data.observed_pairs ?? data.total)],
            ['Позиций с дефицитом', number(data.observed_stockouts)],
            ['Часов без товара', number(data.observed_hours)],
          ]}/>
        </section>
        <section>
          <h3 className="mb-3 text-xl">Прогноз на {formatFull(report.target_date)}</h3>
          <Facts className="grid-cols-2" items={[
            ['Предупреждения', number(data.alerts)],
            ['Потери спроса', number(data.lost_demand, 2), 'Норм. ед.'],
          ]}/>
        </section>
        <section>
          <h3 className="mb-3 text-xl">Товары с дефицитом</h3>
          {products.error ? <Message title="Не удалось загрузить товары" action={<Button onClick={() => products.refetch()}>Повторить</Button>}>{products.error.message}</Message>
          : !productData ? <div role="status" aria-label="Загрузка товаров с дефицитом"><Skeleton className="h-40"/></div>
          : rows.length ? <table className="store-detail-table num" aria-label="Товары магазина с дефицитом">
            <thead><tr><th scope="col">Товар</th><th scope="col">Без товара</th><th scope="col" aria-sort="descending">Риск ↓</th></tr></thead>
            <tbody>{rows.map(r => <tr key={r.product_id}>
              <td><b>Товар {r.product_id}</b><small>{categoryName(r.first_category_id, report.labels.categories)}</small></td>
              <td className="text-beet font-semibold">{number(r.oos_today)} ч</td>
              <td><RiskTag value={r.probability} threshold={report.cost.threshold}/></td>
            </tr>)}</tbody>
          </table> : <p className="text-sm text-muted">{data.observed_pairs === 0 ? 'Факт за выбранную дату недоступен.' : 'За выбранную дату по позициям с известным фактом дефицита не было.'}</p>}
          <Link className={buttonClass('quiet') + ' mt-4'} to={'/analytics?store=' + selected.store_id + '&sort=oos_today#positions'} onClick={onClose}>
            Все позиции магазина <ArrowUpRight size={16}/>
          </Link>
        </section>
      </div>}
    </>}
  </Drawer>;
}
