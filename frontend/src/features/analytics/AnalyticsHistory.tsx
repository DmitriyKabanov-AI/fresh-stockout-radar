import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useEda } from '../../api/client';
import { useReportData } from '../../app/ReportContext';
import { Message, Panel, Skeleton, Button } from '../../components/ui';
import { HourCurve, MonthlyChart } from '../monitoring/DatasetCharts';
import { CityHeatmap } from '../stores/CityHeatmap';
import { CategoryBars } from '../products/CategoryBars';
import { formatFull } from '../../lib/format';

const views = [
  ['hours', 'По часам', 'Средняя доля пустых полок в течение суток от 06:00.'],
  ['months', 'По месяцам', 'Доля дневных наблюдений с дефицитом в анализируемом суточном интервале.'],
  ['cities', 'По городам', 'Доля пустых полок по городу и часу. Нажмите на ячейку, чтобы перейти к магазинам города.'],
  ['categories', 'По категориям', 'Доля дней с дефицитом в анализируемом суточном интервале. Нажмите на категорию, чтобы перейти к её товарам.'],
] as const;
type View = typeof views[number][0];

export function AnalyticsHistory() {
  const report = useReportData();
  const eda = useEda(report.run_id);
  const [view,setView] = useState<View>('months');
  const navigate = useNavigate();
  const active = views.find(v=>v[0]===view)!;
  const data = eda.data;
  return <Panel className="aw-history" title="Исторические закономерности"
    note={data ? 'История датасета · '+formatFull(data.spark.date_min)+' — '+formatFull(data.spark.date_max) : 'История датасета'}>
    <div className="aw-segment" role="group" aria-label="Исторический график">
      {views.map(([key,label])=><button type="button" key={key} aria-pressed={key===view} onClick={()=>setView(key)}>{label}</button>)}
    </div>
    <p className="aw-history-note">{active[2]}</p>
    {eda.error ? <Message title="История недоступна" action={<Button onClick={()=>eda.refetch()}>Повторить</Button>}>{eda.error.message}</Message>
      : !data ? <Skeleton className="h-64"/>
      : <div className="aw-history-plot" key={view}>
        {view==='hours' && <HourCurve eda={data}/>}
        {view==='months' && <MonthlyChart eda={data}/>}
        {view==='cities' && <div className="heat-scroll"><CityHeatmap eda={data} labels={report.labels.cities}
          onSelect={id=>void navigate('/analytics?city='+id+'#store-analytics')}/></div>}
        {view==='categories' && <CategoryBars eda={data} labels={report.labels.categories}
          onSelect={id=>void navigate('/analytics?category='+id+'#product-analytics')}/>}
      </div>}
  </Panel>;
}
