import { useState } from 'react';
import { useEda, useStores } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { RankList } from '../components/middle/RankList';
import { Button, Field, Message, PageTitle, Panel, Skeleton } from '../components/ui';
import { CityHeatmap } from '../features/stores/CityHeatmap';
import { cityName } from '../lib/format';
import { useQueryState } from '../lib/useQueryState';

export default function Stores() {
  const report = useReportData();
  const { getNumber, set } = useQueryState();
  const city = getNumber('city');
  const [limit, setLimit] = useState(20);
  const eda = useEda(report.run_id);
  const stores = useStores(report.run_id, city);
  return (
    <>
      <PageTitle title="Магазины">Где полки пустеют чаще и кому грозят самые большие потери в ближайшем цикле.</PageTitle>
      <div className="space-y-6">
        <Panel title="Пустые полки по городам и часам" note="Вся история датасета, от поставки в 06:00. Нажмите на строку, чтобы отобрать магазины города.">
          {eda.error ? <Message title="График не загрузился">{eda.error.message}</Message>
            : eda.data ? <CityHeatmap eda={eda.data} labels={report.labels.cities} onSelect={(id) => set({ city: id })} /> : <Skeleton className="h-80" />}
        </Panel>
        <Panel title="Прогноз по магазинам" action={
          <Field label="Город"><select className="field" value={city ?? ''} onChange={(e) => set({ city: e.target.value || undefined })}>
            <option value="">Все города</option>
            {report.cities.map((id) => <option key={id} value={id}>{cityName(id, report.labels.cities)}</option>)}
          </select></Field>}>
          {stores.error ? <Message title="Магазины не загрузились">{stores.error.message}</Message> : !stores.data ? <Skeleton className="h-96" /> : (
            <>
              <RankList rows={stores.data} limit={limit} idKey="store_id" name="Магазин" detail={(r) => cityName(r.city_id, report.labels.cities)} />
              {stores.data.length > limit && <Button className="mt-4" onClick={() => setLimit(limit + 40)}>Показать ещё</Button>}
            </>)}
        </Panel>
      </div>
    </>
  );
}
