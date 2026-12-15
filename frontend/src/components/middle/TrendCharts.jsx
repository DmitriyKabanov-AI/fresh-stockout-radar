import React from 'react';
import {Panel,fmt,pct} from '../ui';
import {MidChart,Lead,mean,sum,pp,isNum} from './shared';

/** Два графика по report.trend: доля дефицита (факт/прогноз) и продажи против оценки потерь. */
export default function TrendCharts({report}){
 const trend=Array.isArray(report.trend)?report.trend:[];
 const bias=mean(trend.map(r=>isNum(r.predicted)&&isNum(r.actual)?r.predicted-r.actual:null));
 const lead1=bias==null?'Динамика дефицита недоступна':Math.abs(bias)<.005?'Прогноз в среднем совпадает с фактом: расхождение меньше 0,5 п.п.':`Прогноз в среднем ${bias>0?'завышает':'занижает'} долю дефицита на ${pp(bias)}`;
 const sales=sum(trend.map(r=>r.observed_sales)),lost=sum(trend.map(r=>r.estimated_lost_demand));
 const lead2=sales>0?`Оценка потерь — ${pct(lost/sales)} к наблюдаемым продажам за тестовый период`:'Продажи за период недоступны';
 return <div className="two">
  <Panel title="Дефицит по дням: факт vs прогноз" sub="Доля пар «магазин × товар» с дефицитом · только тестовый период">
   <Lead>{lead1}</Lead>
   <MidChart data={trend} series={[{key:'actual',name:'Факт',color:'var(--accent)'},{key:'predicted',name:'Прогноз (средний риск)',color:'var(--blue)',dash:true}]} y="pct" domain={[0,'auto']} yLabel="Доля пар с дефицитом, %" xLabel="Дата" label={lead1}/>
   <small className="muted">Прогноз — средняя вероятность дефицита по парам за день. Исторический benchmark, а не текущие даты.</small>
  </Panel>
  <Panel title="Наблюдаемые продажи vs оценка потерь" sub="Сумма по тестовой выборке; выборка может быть ограничена cap">
   <Lead>{lead2}</Lead>
   <MidChart data={trend} series={[{key:'observed_sales',name:'Наблюдаемые продажи',color:'var(--blue)'},{key:'estimated_lost_demand',name:'Потерянный спрос (оценка)',color:'var(--amber)',dash:true}]} y="num" digits={1} domain={[0,'auto']} yLabel="Норм. ед. продаж" xLabel="Дата" label={lead2}/>
   <small className="muted">Истинные продажи во время дефицита не наблюдаются: потери восстановлены по историческому почасовому профилю спроса. Итого за период: продажи {fmt(sales,0)}, потери ≈ {fmt(lost,0)} норм. ед.</small>
  </Panel>
 </div>;
}
