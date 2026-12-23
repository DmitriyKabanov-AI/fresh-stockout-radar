import { useId, type CSSProperties } from 'react';
import { Layers3, TriangleAlert, Clock3, BellRing, TrendingDown, type LucideIcon } from 'lucide-react';
import type { AnalyticsSnapshot, AnalyticsTrend } from '../../api/types';
import { formatFull, formatShort, number, percent } from '../../lib/format';

import { lossAfterPurchase } from './purchaseScenario';

type Key = 'observed_pairs' | 'observed_stockouts' | 'observed_hours' | 'alerts' | 'loss_rate';

function Sparkline({ series, keyName, label }: { series: AnalyticsTrend[]; keyName: Key; label: string }) {
  const id = 'ak' + useId().replace(/:/g,'');
  const valid = series.flatMap((p,i) => p[keyName] == null ? [] : [{i,v:p[keyName]!}]);
  if (!valid.length) return <div className="ak-spark-empty">Нет наблюдений</div>;
  const min = Math.min(...valid.map(p=>p.v)), max = Math.max(...valid.map(p=>p.v));
  const coords = valid.map(p=>({ ...p, x: series.length===1 ? 99 : 2+96*p.i/(series.length-1), y: max===min ? 17 : 30-26*(p.v-min)/(max-min) }));
  // Пропуски не соединяем линией.
  const chunks: typeof coords[] = [];
  for(const point of coords) {
    const run=chunks.at(-1);
    if(run && point.i===run.at(-1)!.i+1) run.push(point);
    else chunks.push([point]);
  }
  const line = (points: typeof coords) => points.map((p,i)=> (i?'L':'M')+p.x.toFixed(2)+','+p.y.toFixed(2)).join(' ');
  return <svg className="ak-spark" viewBox="0 0 101 36" preserveAspectRatio="none" role="img"
    aria-label={label + ' · ' + formatShort(series[0].date) + '–' + formatShort(series.at(-1)!.date)}>
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--ak-color)" stopOpacity=".23"/><stop offset="1" stopColor="var(--ak-color)" stopOpacity="0"/></linearGradient></defs>
    {chunks.map((points,i)=><g key={i}>
      {points.length>1 && <path d={line(points)+' L'+points.at(-1)!.x+',36 L'+points[0].x+',36 Z'} fill={'url(#'+id+')'}/>}
      <path d={line(points)} fill="none" stroke="var(--ak-color)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
      {points.length===1 && <circle cx={points[0].x} cy={points[0].y} r="1.8" fill="var(--ak-color)"/>}
    </g>)}
    {coords.at(-1)!.i===series.length-1 && coords.length>1 && <circle cx={coords.at(-1)!.x} cy={coords.at(-1)!.y} r="2" fill="var(--ak-color)"/>}
  </svg>;
}

function Delta({ current, previous, rate, neutral }: {current:number|null; previous:number|null|undefined; rate:boolean;neutral:boolean}) {
  if(current===null || previous==null || (!rate && previous===0)) return <span className="ak-delta neutral">Нет сравнения</span>;
  const diff=rate ? (current-previous)*100 : (current-previous)/previous*100;
  const rounded=Math.round(diff*10)/10;
  return <span className={'ak-delta '+(neutral || rounded===0?'neutral':rounded>0?'bad':'good')}>
    {rounded>0?'↑ +':rounded<0?'↓ ':''}{number(rounded,1)}{rate?' п.п.':'%'} <small>к пред. дню</small>
  </span>;
}

export function AnalyticsKpis({data,threshold,purchasePercent=0}:{data:AnalyticsSnapshot;threshold:number;purchasePercent?:number}) {
  const s=data.summary,d=data.dashboard;
  const date=formatFull(data.target_date);
  const loss=lossAfterPurchase(s.demand,s.lost_demand,purchasePercent);
  const trend=purchasePercent>0 ? d.trend.map((p,i)=>({...p,loss_rate:p.loss_rate==null?null:i===d.trend.length-1?(s.demand?loss/s.demand:null):Math.max(0,p.loss_rate-(1-p.loss_rate)*purchasePercent/100)})) : d.trend;
  const items:{key:Key;label:string;value:number|null;sub:string;Icon:LucideIcon;color:string;rate?:boolean}[]=[
    {key:'observed_pairs',label:'Позиций отслеживается',value:data.observed_pairs,sub:number(d.observed_stores)+' магазинов · '+number(d.observed_categories)+' категорий',Icon:Layers3,color:'var(--s1)'},
    {key:'observed_stockouts',label:'Позиции с дефицитом',value:data.observed_stockouts,sub:(data.observed_pairs && data.observed_stockouts!==null ? percent(data.observed_stockouts/data.observed_pairs,1)+' ассортимента' : 'Факт неизвестен')+' · '+date,Icon:TriangleAlert,color:'var(--s4)'},
    {key:'observed_hours',label:'Часы без товара',value:data.observed_hours,sub:(data.observed_stockouts && data.observed_hours!==null ? number(data.observed_hours/data.observed_stockouts,1)+' ч на позицию с дефицитом' : (data.day_curve.length===24?'За полный цикл':'За контрольный интервал'))+' · '+date,Icon:Clock3,color:'var(--s2)'},
    {key:'alerts',label:'Предупреждения',value:s.alerts,sub:'Риск от '+percent(threshold,1)+' · '+date,Icon:BellRing,color:'var(--s3)'},
    {key:'loss_rate',label:'Ожидаемые потери спроса',value:s.demand?loss/s.demand:null,sub:number(loss,2)+' норм. ед. · '+(purchasePercent>0?'с закупкой · ':'')+date,Icon:TrendingDown,color:'var(--violet)',rate:true},
  ];
  return <dl className="stats num analytics-kpis" aria-label="Ключевые показатели">
    {items.map(({key,label,value,sub,Icon,color,rate})=><div key={key} className="stat ak-card" style={{'--ak-color':color} as CSSProperties}>
      <dt><span><Icon size={17} aria-hidden/></span>{label}</dt>
      <dd>{rate?percent(value,1):number(value)}</dd>
      <dd className="ak-meta"><Delta current={value} previous={trend.at(-2)?.[key]} rate={!!rate} neutral={key==='observed_pairs'}/><span className="ak-sub">{sub}</span></dd>
      <dd className="ak-chart"><Sparkline series={trend} keyName={key} label={label}/></dd>
    </div>)}
  </dl>;
}
