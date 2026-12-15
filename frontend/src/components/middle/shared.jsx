import React,{useId} from 'react';
import {useReducedMotion} from 'framer-motion';
import {ResponsiveContainer,LineChart,Line,CartesianGrid,XAxis,YAxis,Tooltip,ReferenceLine} from 'recharts';
import {Info,CircleAlert,OctagonAlert,ClipboardCheck,Eye} from 'lucide-react';
import {fmt,pct} from '../ui';

/* ---------- Форматирование ---------- */
export const isNum=v=>v!=null&&Number.isFinite(+v);
export const mean=arr=>{const v=arr.filter(isNum).map(Number);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null};
export const sum=arr=>arr.filter(isNum).reduce((a,b)=>a+Number(b),0);
const toDate=v=>{if(typeof v!=='string')return null;const d=new Date(/^\d{4}-\d{2}-\d{2}$/.test(v)?v+'T00:00:00':v);return Number.isNaN(d.getTime())?null:d};
export const fmtDate=(v,long=false)=>{const d=toDate(v);if(!d)return String(v??'—');return long?d.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'}):d.toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'})};
/** Процентные пункты: 0.012 → «1,2 п.п.» */
export const pp=v=>isNum(v)?`${fmt(Math.abs(v)*100,1)} п.п.`:'—';
export const signed=(v,d=4)=>isNum(v)?(v>0?'+':v<0?'−':'')+fmt(Math.abs(v),d):'—';

/* ---------- Статусы очереди ---------- */
/** Порог «критично» совпадает с готовым пресетом фильтра «Риск от 80%». */
export const CRITICAL_RISK=.8;
export const STATUS={
 critical:{label:'Критично',icon:OctagonAlert,color:'var(--red)'},
 check:{label:'Проверить',icon:ClipboardCheck,color:'var(--amber)'},
 watch:{label:'Наблюдать',icon:Eye,color:'var(--accent)'}
};
export const statusOf=(p,t)=>p>=t&&p>=CRITICAL_RISK?'critical':p>=t?'check':'watch';
export function StatusPill({status}){const s=STATUS[status];const Icon=s.icon;return <span className={'mid-status '+status}><Icon size={12} aria-hidden="true"/>{s.label}</span>}

/* ---------- Заголовок секции в формате проекта ---------- */
export function SectionHead({n,code,title,extra}){return <div className="section-line"><div><div className="eyebrow">{n} / {code}</div><h2>{title}</h2></div>{extra}</div>}

/* ---------- Info-подсказка: hover + клавиатурный фокус ---------- */
export function InfoTip({label,text}){const id=useId();return <span className="mid-tip"><button type="button" className="mid-tip-btn" aria-label={`Что такое ${label}`} aria-describedby={id}><Info size={13} aria-hidden="true"/></button><span role="tooltip" id={id} className="mid-tip-body">{text}</span></span>}

/* ---------- Empty state ---------- */
export function Empty({title,children,action}){return <div className="mid-empty" role="status"><CircleAlert size={16} aria-hidden="true"/><div><b>{title}</b>{children&&<p>{children}</p>}{action}</div></div>}

/* ---------- Вывод блока ---------- */
export const Lead=({children})=><h3 className="mid-lead">{children}</h3>;

/* ---------- Линейный график в стиле Plot, но с подписями осей, русским tooltip и референсными линиями ---------- */
const xFormatters={date:(v,long)=>fmtDate(v,long),pct:v=>pct(v),category:v=>String(v)};
export const yFormatters={pct:(v,d)=>pct(v),num:(v,d)=>fmt(v,d),hours:(v,d)=>`${fmt(v,d)} ч`};

function ChartTip({active,payload,label,fx,fy,xTitle}){
 if(!active||!payload?.length)return null;
 return <div className="mid-tooltip"><b>{xTitle?`${xTitle}: `:''}{fx(label,true)}</b>{payload.filter(p=>isNum(p.value)).map(p=><div key={p.dataKey}><i style={{background:p.color}}/><span>{p.name}</span><strong>{fy(p.value)}</strong></div>)}</div>;
}

export function Legend({items}){return <ul className="mid-legend" aria-hidden="true">{items.map(s=><li key={s.name}><i className={s.dash?'dash':''} style={{'--c':s.color}}/>{s.name}</li>)}</ul>}

export function MidChart({data,x='date',xKind='date',series,y='num',digits=2,domain,height=250,refY=[],refX=[],xLabel,yLabel,xTitle,label}){
 const reduced=useReducedMotion();
 if(!Array.isArray(data)||!data.length)return <div className="mid-chart-empty" style={{height}}><Empty title="Нет данных для графика">В отчёте нет точек для этого блока.</Empty></div>;
 const fx=xFormatters[xKind]||xFormatters.category;const fy=v=>(yFormatters[y]||yFormatters.num)(v,digits);
 const numeric=xKind==='pct';
 return <figure className="mid-figure">
  <Legend items={[...series,...refY.filter(r=>r.legend).map(r=>({name:r.legend,color:r.color,dash:true})),...refX.filter(r=>r.legend).map(r=>({name:r.legend,color:r.color,dash:true}))]}/>
  {yLabel&&<div className="mid-axis y">{yLabel}</div>}
  <div className="chart" style={{height}} role="img" aria-label={label}>
   <ResponsiveContainer width="100%" height="100%">
    <LineChart data={data} margin={{top:8,right:14,bottom:4,left:0}}>
     <CartesianGrid stroke="var(--line)" strokeDasharray="4 5" vertical={false}/>
     <XAxis dataKey={x} type={numeric?'number':'category'} domain={numeric?[0,1]:undefined} tick={{fill:'var(--muted)',fontSize:11}} tickLine={false} axisLine={{stroke:'var(--line)'}} minTickGap={22} tickFormatter={v=>fx(v,false)}/>
     <YAxis width={56} tick={{fill:'var(--muted)',fontSize:11}} tickLine={false} axisLine={false} domain={domain||['auto','auto']} tickFormatter={v=>y==='pct'?pct(v):fmt(v,v!==0&&Math.abs(v)<10?2:0)}/>
     <Tooltip cursor={{stroke:'var(--muted)',strokeDasharray:'3 4'}} content={<ChartTip fx={fx} fy={fy} xTitle={xTitle}/>}/>
     {refY.map(r=><ReferenceLine key={'y'+r.y} y={r.y} stroke={r.color} strokeDasharray="5 4" strokeWidth={1.5} ifOverflow="extendDomain"/>)}
     {refX.map(r=><ReferenceLine key={'x'+r.key} x={r.x} stroke={r.color} strokeDasharray="5 4" strokeWidth={1.5}/>)}
     {series.map(s=><Line key={s.key} name={s.name} type="linear" dataKey={s.key} stroke={s.color} strokeWidth={2.2} strokeDasharray={s.dash?'6 4':undefined} dot={data.length<20?{r:3}:false} activeDot={{r:4}} isAnimationActive={!reduced} animationDuration={500} connectNulls={false}/>)}
    </LineChart>
   </ResponsiveContainer>
  </div>
  {xLabel&&<div className="mid-axis x">{xLabel}</div>}
 </figure>;
}
