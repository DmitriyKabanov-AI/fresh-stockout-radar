import { Layers3, Search, X, ChevronDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { AvailabilityCategory, AvailabilityCounts, Report } from '../../api/types';
import { Panel } from '../../components/ui';
import { categoryName, formatFull, number, percent, slotTime } from '../../lib/format';

const colors=['var(--s1)','var(--s2)','var(--s4)','var(--muted)'];
const labels=['Без дефицита и риска','Риск дефицита','Дефицит','Факт неизвестен'];
const total=(v:AvailabilityCounts)=>v.reduce((a,b)=>a+b,0);
const ratio=(v:number,n:number)=>n?v/n:0;
const sum=(values: AvailabilityCounts[]):AvailabilityCounts => values.reduce<AvailabilityCounts>((a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2],a[3]+b[3]],[0,0,0,0]);

function Donut({counts,forecast}:{counts:AvailabilityCounts;forecast:boolean}) {
  const n=total(counts);
  let offset=0;
  return <div className="av-donut">
    <svg viewBox="0 0 200 200" role="img" aria-label="Распределение наличия по группам">
      <circle cx="100" cy="100" r="77" fill="none" stroke="var(--sunken)" strokeWidth="23"/>
      {counts.map((v,i)=>{
        const share=ratio(v,n)*100, start=offset; offset+=share;
        const gap=Math.min(.85,share*.25);
        return share>0?<circle key={i} cx="100" cy="100" r="77" fill="none" stroke={colors[i]} strokeWidth="23"
          pathLength="100" strokeDasharray={Math.max(0,share-gap)+' '+(100-Math.max(0,share-gap))}
          strokeDashoffset={-start-gap/2} transform="rotate(-90 100 100)" className="av-arc"/>:null;
      })}
    </svg>
    <div className="av-center"><b>{n?percent(ratio(counts[0],n),1):'—'}</b><span>без дефицита<br/>и риска</span><small>{forecast?'≈ ':''}{number(counts[0])} поз.</small></div>
  </div>;
}

export function AvailabilityCard({report,categories,category,onCategory,slot,onSlot,mode,onMode,forecastView}:{
  report:Report;categories:AvailabilityCategory[];category:number|null;onCategory:(id:number|null)=>void;
  slot:number;onSlot:(n:number)=>void;mode:'fact'|'forecast';onMode:(m:'fact'|'forecast')=>void;
  forecastView:ReactNode;
}) {
  const forecast=mode==='forecast';
  const [expanded,setExpanded]=useState(false);
  const [search,setSearch]=useState('');
  const values=(c:AvailabilityCategory)=>forecast?(c.forecast[slot]??[0,0,0,0]):c.fact;
  const filtered=category==null?categories:categories.filter(c=>c.category_id===category);
  const counts=sum(filtered.map(values)),n=total(counts);
  const name=category==null?'Вся сеть':categoryName(category,report.labels.categories);
  const endSlot=Math.min(15,report.day_curve.length-1);
  const shownLabels=forecast?['Без предупреждения и дефицита','Остаточный риск','Ожидаемый дефицит','Факт неизвестен']:labels;
  const ranked=[...categories].sort((a,b)=>values(b)[2]-values(a)[2] || a.category_id-b.category_id);
  const filteredCats=ranked.filter(c=>categoryName(c.category_id,report.labels.categories).toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')));
  const visible=expanded || search ? filteredCats : filteredCats.slice(0,6);
  return <Panel className="av-card aw-availability" title="Наличие на полках"
    note={forecast?'Математическое ожидание к '+slotTime(slot)+(slot>=18?' (+1 день)':'')+' · '+formatFull(report.target_date):'Факт за часы торговли · '+formatFull(report.target_date)}
    action={<div className="av-pills" role="group" aria-label="Режим наличия">
      <button type="button" aria-pressed={!forecast} onClick={()=>onMode('fact')}>Факт</button>
      <button type="button" aria-pressed={forecast} onClick={()=>{if(!forecast)onSlot(endSlot);onMode('forecast');}}>К {slotTime(forecast?slot:endSlot)}</button>
    </div>}>
    <div className="aw-visual-grid"><div className="aw-distribution">
    <div className="av-scope"><span>{name}</span>{category!==null&&<button type="button" onClick={()=>onCategory(null)} aria-label="Сбросить категорию"><X size={14}/></button>}</div>
    <div className="av-top">
      <Donut counts={counts} forecast={forecast}/>
      <div className="av-legend num">{counts.map((v,i)=> (i!==3 || v>0) && <div className="av-legend-row" key={i}>
        <i style={{background:colors[i]}}/><span>{shownLabels[i]}</span><b>{forecast?'≈ ':''}{number(v)}</b><small>{n?percent(ratio(v,n),1):'—'}</small>
      </div>)}</div>
    </div>
    <p className="av-definition">{forecast?'Прогноз: ожидаемый дефицит по распределению часа начала; остаточный риск — ожидаемые позиции с предупреждением до конца цикла.':'Дефицит — хотя бы один час без товара. Риск — предупреждение модели среди позиций без фактического дефицита.'}</p>
    </div>{forecastView}</div>
    <div className="aw-category-header">
      <div><h3>Доступность по категориям</h3><span>По числу позиций с дефицитом · выберите категорию для детализации</span></div>
      <label className="store-search"><Search size={15}/><input aria-label="Поиск категории" placeholder="Категория или ID" value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<button type="button" onClick={()=>setSearch('')} aria-label="Очистить поиск категории"><X size={14}/></button>}</label>
    </div>
    <div className={'aw-cat-grid'+(expanded||search?' aw-cat-expanded':'')}>
      {visible.map(c=>{
        const v=values(c),sum=total(v);
        return <button type="button" className="av-cat" key={c.category_id} aria-pressed={category===c.category_id} onClick={()=>onCategory(category===c.category_id?null:c.category_id)}>
          <div className="av-cat-name"><span className="av-cat-icon"><Layers3 size={15}/></span><b>{categoryName(c.category_id,report.labels.categories)}</b><strong>{sum?percent(ratio(v[0],sum),1):'—'}</strong></div>
          <div className="av-cat-bar" aria-hidden>{v.map((a,i)=><i key={i} style={{width:ratio(a,sum)*100+'%',background:colors[i]}}/>)}</div>
          <div className="av-cat-meta">{forecast?'≈ ':''}{number(v[2])} в дефиците · {number(v[1])} под риском{v[3]>0?' · '+number(v[3])+' без факта':''}</div>
        </button>;
      })}
    </div>
    {!visible.length && <p className="text-sm text-muted py-3">Категории не найдены.</p>}
    {!search && categories.length>6 && <button className="aw-expand" type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded?'Свернуть категории':'Все категории · '+number(categories.length)} <ChevronDown size={16} className={expanded?'rotate-180':''}/>
    </button>}
  </Panel>;
}
