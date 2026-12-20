import { useState } from 'react';
import { useEda, useProducts } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { RankList } from '../components/middle/RankList';
import { Button, Field, Message, PageTitle, Panel, Skeleton } from '../components/ui';
import { CategoryBars } from '../features/products/CategoryBars';
import { categoryName } from '../lib/format';
import { useQueryState } from '../lib/useQueryState';

export default function Products() {
  const report = useReportData();
  const { getNumber, set } = useQueryState();
  const category = getNumber('category');
  const [limit, setLimit] = useState(20);
  const eda = useEda(report.run_id);
  const products = useProducts(report.run_id, category);
  return (
    <>
      <PageTitle title="Товары">Какие товары и категории заканчиваются чаще и где потеряется больше спроса.</PageTitle>
      <div className="space-y-6">
        <Panel title="Дни с дефицитом по категориям" note="Вся история датасета, часы торговли 6:00–22:00. Нажмите на полосу, чтобы отобрать товары.">
          {eda.error ? <Message title="График не загрузился">{eda.error.message}</Message>
            : eda.data ? <CategoryBars eda={eda.data} labels={report.labels.categories} onSelect={(id) => set({ category: id })} /> : <Skeleton className="h-48" />}
        </Panel>
        <Panel title="Прогноз по товарам" action={
          <Field label="Категория"><select className="field" value={category ?? ''} onChange={(e) => set({ category: e.target.value || undefined })}>
            <option value="">Все категории</option>
            {report.categories.map((id) => <option key={id} value={id}>{categoryName(id, report.labels.categories)}</option>)}
          </select></Field>}>
          {products.error ? <Message title="Товары не загрузились">{products.error.message}</Message> : !products.data ? <Skeleton className="h-96" /> : (
            <>
              <RankList rows={products.data} limit={limit} idKey="product_id" name="Товар" detail={(r) => categoryName(r.first_category_id, report.labels.categories)} />
              {products.data.length > limit && <Button className="mt-4" onClick={() => setLimit(limit + 40)}>Показать ещё</Button>}
            </>)}
        </Panel>
      </div>
    </>
  );
}
