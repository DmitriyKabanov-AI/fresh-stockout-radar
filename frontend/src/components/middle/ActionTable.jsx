import React,{useState} from 'react';
import {motion} from 'framer-motion';
import {ArrowUpRight,ArrowDown,ChevronLeft,ChevronRight,SlidersHorizontal,RotateCcw,ChevronDown} from 'lucide-react';
import {Panel,fmt,pct} from '../ui';
import {StatusPill,STATUS,statusOf,CRITICAL_RISK,Empty} from './shared';

const PAGE=20;
const SORTS=[['lost_demand','Потери'],['probability','Риск дефицита'],['expected_hours','Часы без товара'],['demand_forecast','Прогноз спроса']];
const RISKS=[['0','Любой'],['0.2','20%'],['0.5','50%'],['0.8','80%']];

function activeFilters(f){const a=[];if(f.city!=='')a.push(`Город ${f.city}`);if(f.category!=='')a.push(`Категория ${f.category}`);if(f.store!=='')a.push(`Магазин #${f.store}`);if(f.product!=='')a.push(`Товар #${f.product}`);if(f.min_risk!=='0')a.push(`Риск от ${pct(+f.min_risk)}`);return a}

function SortTh({id,sort,onSort,children,className}){const active=sort===id;return <th aria-sort={active?'descending':'none'} className={className}><button type="button" className={'mid-sort'+(active?' active':'')} onClick={()=>onSort(id)} aria-label={`Сортировать по колонке «${children}», по убыванию`}>{children}{active&&<ArrowDown size={12} aria-hidden="true"/>}</button></th>}

/** Главная таблица «Что проверить сегодня». Данные — /predictions, фильтры и страницы — состояние App. */
export default function ActionTable({report,rows,total,filters,page,setPage,onFilter,onReset,rowLoading,rowError,threshold,onSelect}){
 const [open,setOpen]=useState(false);
 const act=activeFilters(filters);
 const showSkeleton=rowLoading&&!rows.length;
 return <Panel title="Что проверить сегодня" sub="Сначала позиции с наибольшими потерями. Нажмите на строку, чтобы открыть почасовой профиль товара." extra={<span className="tag">{fmt(total,0)} записей</span>}>
  <div className="mid-toolbar">
   <button type="button" className={'mid-filter-btn'+(act.length?' on':'')} aria-expanded={open} aria-controls="mid-filters" onClick={()=>setOpen(o=>!o)}><SlidersHorizontal size={14} aria-hidden="true"/>Фильтры ({act.length})<ChevronDown size={14} aria-hidden="true" className={open?'mid-rot':''}/></button>
   <label className="mid-inline-select">Сортировка<select value={filters.sort} onChange={e=>onFilter('sort',e.target.value)}>{SORTS.map(([v,s])=><option key={v} value={v}>{s}</option>)}</select></label>
   {act.length>0&&<span className="mid-active" aria-live="polite">{act.join(' · ')}</span>}
   {act.length>0&&<button type="button" className="mid-reset" onClick={onReset}><RotateCcw size={13} aria-hidden="true"/>Сбросить</button>}
  </div>
  {open&&<motion.div id="mid-filters" className="filters mid-filters" initial={{opacity:0,y:-4}} animate={{opacity:1,y:0}} transition={{duration:.18}}>
   <label>Город<select value={filters.city} onChange={e=>onFilter('city',e.target.value)}><option value="">Все</option>{report.cities.map(v=><option key={v}>{v}</option>)}</select></label>
   <label>Категория<select value={filters.category} onChange={e=>onFilter('category',e.target.value)}><option value="">Все</option>{report.categories.map(v=><option key={v}>{v}</option>)}</select></label>
   <label>Магазин (ID)<input type="number" min="0" value={filters.store} onChange={e=>onFilter('store',e.target.value)} placeholder="Все"/></label>
   <label>Товар (ID)<input type="number" min="0" value={filters.product} onChange={e=>onFilter('product',e.target.value)} placeholder="Все"/></label>
   <label>Риск дефицита от<select value={filters.min_risk} onChange={e=>onFilter('min_risk',e.target.value)}>{RISKS.map(([v,s])=><option value={v} key={v}>{s}</option>)}</select></label>
  </motion.div>}
  {rowError&&<div className="error mid-row-error" role="alert">Не удалось загрузить очередь: {rowError}. Измените фильтры или обновите отчёт кнопкой вверху страницы.</div>}
  <div className="table-wrap mid-table-wrap" aria-busy={rowLoading}>
   <table className="mid-table">
    <caption className="mid-sr">Очередь действий на {report.target_date}, порог решения {pct(threshold)}</caption>
    <thead><tr>
     <th scope="col">Магазин / Товар</th><th scope="col">Город / категория</th>
     <SortTh id="probability" sort={filters.sort} onSort={v=>onFilter('sort',v)}>Риск дефицита</SortTh>
     <SortTh id="expected_hours" sort={filters.sort} onSort={v=>onFilter('sort',v)} className="num">Ожидаемые часы без товара</SortTh>
     <SortTh id="lost_demand" sort={filters.sort} onSort={v=>onFilter('sort',v)} className="num">Потерянный спрос (оценка)</SortTh>
     <th scope="col">Решение</th>
    </tr></thead>
    <tbody>
     {showSkeleton&&Array.from({length:8},(_,i)=><tr key={'sk'+i} className="mid-skel-row" aria-hidden="true"><td colSpan={6}><div className="skeleton mid-skel-line"/></td></tr>)}
     {!showSkeleton&&rows.map(r=>{const st=statusOf(r.probability,threshold);return <tr key={`${r.store_id}-${r.product_id}`} onClick={()=>onSelect(r)}>
      <td><button className="row-button" aria-label={`Открыть карточку: магазин ${r.store_id}, товар ${r.product_id}`} onClick={e=>{e.stopPropagation();onSelect(r)}}>#{r.store_id} <span>/</span> #{r.product_id} <ArrowUpRight size={12}/></button></td>
      <td><span className="mid-cell-main">Город {r.city_id}</span><small className="mid-cell-sub">Категория {r.first_category_id}</small></td>
      <td><div className="risk"><span>{pct(r.probability)}</span><div><motion.i initial={{width:0}} animate={{width:`${r.probability*100}%`}} style={{background:STATUS[st].color}}/></div></div></td>
      <td className="num">{fmt(r.expected_hours,1)} ч</td>
      <td className="num"><span className="loss">{fmt(r.lost_demand,2)}</span><small className="mid-cell-sub">из спроса {fmt(r.demand_forecast,1)}</small></td>
      <td><StatusPill status={st}/></td>
     </tr>})}
    </tbody>
   </table>
   {!rows.length&&!rowLoading&&!rowError&&<Empty title="Нет позиций под эти фильтры" action={act.length>0&&<button type="button" className="mid-reset" onClick={onReset}><RotateCcw size={13} aria-hidden="true"/>Сбросить фильтры</button>}>Попробуйте снизить минимальный риск или выбрать другой город.</Empty>}
  </div>
  <div className="mid-table-foot">
   <p className="mid-status-legend"><StatusPill status="critical"/> риск ≥ {pct(CRITICAL_RISK)} и выше порога · <StatusPill status="check"/> выше порога решения {pct(threshold)} · <StatusPill status="watch"/> ниже порога. Порог меняется в блоке <a href="#decision">«Сколько стоит ошибка»</a>. Потери — норм. ед., расчётная оценка.</p>
   <div className="pagination"><small aria-live="polite">{rowLoading?'Загрузка…':`${total?page*PAGE+1:0}–${Math.min((page+1)*PAGE,total)} из ${total}`}</small><button aria-label="Назад" disabled={page===0} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={17}/></button><button aria-label="Вперёд" disabled={(page+1)*PAGE>=total} onClick={()=>setPage(p=>p+1)}><ChevronRight size={17}/></button></div>
  </div>
 </Panel>;
}
