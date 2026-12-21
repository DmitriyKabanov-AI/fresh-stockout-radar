import { Layers3, Search, X, ChevronDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { AvailabilityCategory, AvailabilityCounts, Report } from '../../api/types';
import { Panel } from '../../components/ui';
import type { NightCoverage } from './supplyScenario';
import { AnalyticsHorizon } from './AnalyticsHorizon';
import { categoryName, formatFull, number, percent, slotTime } from '../../lib/format';

const colors=['var(--s1)','var(--s2)','var(--s4)','var(--muted)'];
const labels=['В наличии','Риск дефицита','Нет в наличии','Факт неизвестен'];
const total=(v:AvailabilityCounts)=>v.reduce((a,b)=>a+b,0);
const ratio=(v:number,n:number)=>n?v/n:0;
const sum=(values: AvailabilityCounts[]):AvailabilityCounts => values.reduce<AvailabilityCounts>((a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2],a[3]+b[3]],[0,0,0,0]);

const centerLabels=['в наличии','под риском','нет в наличии','нет прогноза'];
const emptyCounts:AvailabilityCounts=[0,0,0,0];

function Donut({counts,active,slot,onHover,onSelect}:{counts:AvailabilityCounts;active:number;slot:number;
  onHover:(i:number|null)=>void;onSelect:(i:number)=>void}) {
  const n=total(counts);
  let offset=0;
  return <div className="av-donut">
    <svg viewBox="0 0 200 200" role="img" aria-label="Наличие на полках: прогноз распределения к выбранному часу" onPointerLeave={()=>onHover(null)}>
      <circle cx="100" cy="100" r="78" fill="none" stroke="var(--sunken)" strokeWidth="24"/>
      {counts.map((v,i)=>{
        const share=ratio(v,n)*100, start=offset; offset+=share;
        const gap=Math.min(1.4,share*.20);
        return share>0?<circle key={i} cx="100" cy="100" r="78" fill="none" stroke={colors[i]} strokeWidth="24"
          pathLength="100" strokeDasharray={Math.max(0,share-gap)+' '+(100-Math.max(0,share-gap))}
          strokeDashoffset={-start-gap/2} transform="rotate(-90 100 100)" className="av-arc"
          data-active={active===i} data-segment={i} onPointerEnter={()=>onHover(i)}
          onClick={()=>onSelect(i)}><title>{labels[i]} · {number(v)} поз. · {percent(ratio(v,n),1)}</title></circle>:null;
      })}
    </svg>
    <div className="av-center" aria-live="polite">
      <b>{n?percent(ratio(counts[active],n),1):'—'}</b>
      <span>{centerLabels[active]}<br/>к {slotTime(slot)}{slot>=18&&<sup> +1</sup>}</span>
      <small>{number(counts[active])} поз.</small>
    </div>
  </div>;
}

export function AvailabilityCard({report,categories,category,onCategory,forecastView,slot,supplyView,scenarioActive,modelSlots,night}:{
  report:Report;categories:AvailabilityCategory[];category:number|null;onCategory:(id:number|null)=>void;
  forecastView:ReactNode;slot:number;modelSlots:number;night:NightCoverage;supplyView:ReactNode;scenarioActive:boolean;
}) {
  const [expanded,setExpanded]=useState(false);
  const [search,setSearch]=useState('');
  const [selectedSegment,setSelectedSegment]=useState(0);
  const [hoveredSegment,setHoveredSegment]=useState<number|null>(null);
  const [focusedSegment,setFocusedSegment]=useState<number|null>(null);
  const values=(c:AvailabilityCategory)=>c.forecast[slot] ?? emptyCounts;
  const filtered=category==null?categories:categories.filter(c=>c.category_id===category);
  const counts=sum(filtered.map(values)),n=total(counts);
  const active=hoveredSegment ?? focusedSegment ?? selectedSegment;
  const name=category==null?'Вся сеть':categoryName(category,report.labels.categories);
  // Плохое состояние — доля позиций с дефицитом или риском, а не размер категории.
  const badShare=(c:AvailabilityCategory)=>{const v=values(c);return ratio(v[1]+v[2],total(v));};
  const ranked=[...categories].sort((a,b)=>badShare(b)-badShare(a) || ratio(values(b)[2],total(values(b)))-ratio(values(a)[2],total(values(a))) || a.category_id-b.category_id);
  const filteredCats=ranked.filter(c=>categoryName(c.category_id,report.labels.categories).toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')));
  const visible=expanded || search ? filteredCats : filteredCats.slice(0,6);
  return <Panel className="av-card aw-availability" title="Наличие на полках"
    note={(modelSlots===24?'Прогноз на полный цикл 06:00–05:59 (+1 день)':'Прогноз · контрольный интервал 06:00–22:00')+' · '+formatFull(report.target_date)}>
    <AnalyticsHorizon displayedDate={report.target_date}/>
    <div className="aw-visual-grid"><div className="aw-distribution">
    <div className="av-scope"><span>{name}</span>{category!==null&&<button type="button" onClick={()=>onCategory(null)} aria-label="Сбросить категорию"><X size={14}/></button>}</div>
    <div className="av-top">
      <Donut counts={counts} active={active} slot={slot} onHover={setHoveredSegment} onSelect={setSelectedSegment}/>
      <div className="av-legend num" role="group" aria-label="Группы наличия">
        {counts.map((v,i)=> (i!==3 || v>0) && <button type="button" className="av-legend-row" key={i}
          aria-pressed={selectedSegment===i} data-active={active===i}
          onPointerEnter={()=>setHoveredSegment(i)} onPointerLeave={()=>setHoveredSegment(null)}
          onFocus={()=>setFocusedSegment(i)} onBlur={()=>setFocusedSegment(null)}
          onClick={()=>setSelectedSegment(i)}>
          <i style={{background:colors[i]}} aria-hidden/><span>{labels[i]}</span><b>{number(v)}</b><small>{n?percent(ratio(v,n),1):'—'}</small>
        </button>)}
      </div>
    </div>
    <p className="av-definition">{slot>=modelSlots?(night==='missing'?'Ночной профиль недоступен':'Ночная историческая оценка'):scenarioActive?'Сценарий с доп. поставками':'Базовый ML-прогноз'} к {slotTime(slot)}{slot>=18?' (+1 день)':''}: накопленный дефицит и оставшиеся позиции (риск от 50% на день). Значения — математическое ожидание, округлено до целых. Факт за день — в KPI и таблице.{slot>=modelSlots&&(night==='missing'?' Для расчёта ночного профиля выполните в engine: python -m scripts.engine recovery.':night==='partial'?' Для часов без наблюдений прирост не оценивается.':' Прирост рассчитан по истории до закрытого месяца, не отдельной ML-моделью.')}</p>
    {supplyView}
    </div>{forecastView}</div>
    <div className="aw-category-header">
      <div><h3>Доступность по категориям</h3><span>По убыванию доли дефицита и риска к {slotTime(slot)}{slot>=18?' +1':''} · сначала проблемные категории</span></div>
      <label className="store-search"><Search size={15}/><input aria-label="Поиск категории" placeholder="Категория или ID" value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<button type="button" onClick={()=>setSearch('')} aria-label="Очистить поиск категории"><X size={14}/></button>}</label>
    </div>
    <div className={'aw-cat-grid'+(expanded||search?' aw-cat-expanded':'')}>
      {visible.map(c=>{
        const v=values(c),sum=total(v);
        return <button type="button" className="av-cat" key={c.category_id} aria-pressed={category===c.category_id} onClick={()=>onCategory(category===c.category_id?null:c.category_id)}>
          <div className="av-cat-name"><span className="av-cat-icon"><Layers3 size={15}/></span><b>{categoryName(c.category_id,report.labels.categories)}</b><strong>{sum?percent(ratio(v[0],sum),1):'—'}</strong></div>
          <div className="av-cat-bar" aria-hidden>{v.map((a,i)=><i key={i} style={{width:ratio(a,sum)*100+'%',background:colors[i]}}/>)}</div>
          <div className="av-cat-meta">{number(v[2])} в дефиците · {number(v[1])} под риском{v[3]>0?' · '+number(v[3])+' без факта':''}</div>
        </button>;
      })}
    </div>
    {!visible.length && <p className="text-sm text-muted py-3">Категории не найдены.</p>}
    {!search && categories.length>6 && <button className="aw-expand" type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded?'Свернуть категории':'Все категории · '+number(categories.length)} <ChevronDown size={16} className={expanded?'rotate-180':''}/>
    </button>}
  </Panel>;
}
