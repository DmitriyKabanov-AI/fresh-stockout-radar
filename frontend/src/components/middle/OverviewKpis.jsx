import React from 'react';
import {Metric,fmt,pct} from '../ui';
import {mean,pp,isNum} from './shared';

/** Карточки-выводы простым языком. Источник: report.summary, report.cost.threshold, report.trend. */
export default function OverviewKpis({report}){
 const s=report.summary||{};const trend=Array.isArray(report.trend)?report.trend:[];
 const fact=mean(trend.map(r=>r.actual)),forecast=mean(trend.map(r=>r.predicted));
 const gap=isNum(fact)&&isNum(forecast)?forecast-fact:null;
 const cards=[
  {label:'Нужно проверить',value:`${fmt(s.alerts,0)} поз.`,hint:`Риск дефицита выше порога модели ${pct(report.cost?.threshold)}. Всего ${fmt(s.pairs,0)} пар: ${fmt(s.stores,0)} магазинов, ${fmt(s.products,0)} товаров.`},
  {label:'Потерянный спрос (оценка)',value:fmt(s.lost_demand,1),hint:'Норм. ед. продаж, которые могут не состояться из-за пустой полки. Это расчёт, а не факт.',tone:'warning'},
  {label:'Ожидаемые часы без товара',value:`${fmt(s.expected_hours,0)} ч`,hint:`Сумма по всем парам на ${report.target_date}. Средний риск дефицита: ${pct(s.mean_risk)}.`},
  {label:'Ошибка прогноза по дням',value:gap==null?'—':pp(gap),hint:gap==null?'В отчёте нет динамики по дням.':`Тестовый период: дефицит был в среднем у ${pct(fact)} пар, прогноз ждал ${pct(forecast)}.`}
 ];
 return <div className="metric-grid mid-kpis" role="list" aria-label="Главное на дату прогноза">{cards.map((c,i)=><div role="listitem" key={c.label} className="mid-kpi"><Metric i={i} label={c.label} value={c.value} hint={c.hint} tone={c.tone||''}/></div>)}</div>;
}
