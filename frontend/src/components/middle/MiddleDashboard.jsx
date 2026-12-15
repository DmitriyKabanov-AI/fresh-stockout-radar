import React,{useEffect,useRef,useState} from 'react';
import {LayoutDashboard,FlaskConical} from 'lucide-react';
import {useReducedMotion} from 'framer-motion';
import {pct} from '../ui';
import {SectionHead} from './shared';
import OverviewKpis from './OverviewKpis';
import ActionTable from './ActionTable';
import TrendCharts from './TrendCharts';
import CostPanel from './CostPanel';
import AnalystPanel from './AnalystPanel';

const KEY='radar-mid-mode';
const MODES=[['overview','Обзор',LayoutDashboard,'Что горит, сколько потеряем и что делать'],['analyst','Аналитика',FlaskConical,'Калибровка, ROC/PR, baseline, SHAP и PSI']];
/** Якоря сайдбара: какие id живут в каком режиме. */
const ANCHORS={operations:'overview',demand:'overview',decision:'overview',monitor:'analyst'};
const initialMode=()=>{try{const h=window.location.hash.slice(1);if(ANCHORS[h])return ANCHORS[h];return localStorage.getItem(KEY)==='analyst'?'analyst':'overview'}catch{return 'overview'}};

/** Средняя часть страницы: переключатель режима + обзор для руководителя / диагностика для аналитика. */
export default function MiddleDashboard(props){
 const {report,curve,setCurve}=props;
 const [mode,setMode]=useState(initialMode);
 const modeRef=useRef(mode);const pending=useRef(null);const tabs=useRef([]);
 const reduced=useReducedMotion();
 useEffect(()=>{modeRef.current=mode;try{localStorage.setItem(KEY,mode)}catch{}
  if(pending.current){const id=pending.current;pending.current=null;requestAnimationFrame(()=>{document.getElementById(id)?.scrollIntoView({behavior:reduced?'auto':'smooth',block:'start'});history.replaceState(null,'','#'+id)})}},[mode,reduced]);
 /* Клик по якорю из сайдбара или ссылки внутри страницы: если блок в другом режиме — переключаем режим и докручиваем. */
 useEffect(()=>{
  const go=id=>{const need=ANCHORS[id];if(!need||need===modeRef.current)return false;pending.current=id;setMode(need);return true};
  const onClick=e=>{const a=e.target.closest?.('a[href^="#"]');if(!a)return;if(go(a.getAttribute('href').slice(1)))e.preventDefault()};
  const onHash=()=>go(window.location.hash.slice(1));
  document.addEventListener('click',onClick);window.addEventListener('hashchange',onHash);
  const h=window.location.hash.slice(1);if(ANCHORS[h])requestAnimationFrame(()=>document.getElementById(h)?.scrollIntoView({block:'start'}));
  return()=>{document.removeEventListener('click',onClick);window.removeEventListener('hashchange',onHash)}
 },[]);
 const onKey=(e,i)=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const n=e.key==='Home'?0:e.key==='End'?MODES.length-1:(i+(e.key==='ArrowRight'?1:-1)+MODES.length)%MODES.length;setMode(MODES[n][0]);tabs.current[n]?.focus()};
 return <div className="mid">
  <div className="mid-switch">
   <div className="tabs" role="tablist" aria-label="Уровень детализации">{MODES.map(([k,label,Icon],i)=><button key={k} ref={el=>tabs.current[i]=el} role="tab" id={'mid-tab-'+k} aria-selected={mode===k} aria-controls="mid-panel" tabIndex={mode===k?0:-1} className={mode===k?'active':''} onClick={()=>setMode(k)} onKeyDown={e=>onKey(e,i)}><Icon size={14} aria-hidden="true"/>{label}</button>)}</div>
   <p className="mid-switch-note">{MODES.find(m=>m[0]===mode)[3]}. Верхние метрики и блок Spark не зависят от режима.</p>
  </div>
  <div id="mid-panel" role="tabpanel" aria-labelledby={'mid-tab-'+mode}>
   {mode==='overview'?<>
    <section id="operations">
     <SectionHead n="02" code="OPERATIONS" title="Радар дефицита" extra={<span className="tag">{report.warehouse?'CLICKHOUSE':'LOCAL ARTIFACT'}</span>}/>
     <OverviewKpis report={report}/>
     <ActionTable report={report} rows={props.rows} total={props.total} filters={props.filters} page={props.page} setPage={props.setPage} onFilter={props.onFilter} onReset={props.onResetFilters} rowLoading={props.rowLoading} rowError={props.rowError} threshold={props.threshold} onSelect={props.onSelect}/>
    </section>
    <section id="demand">
     <SectionHead n="03" code="DEMAND RECOVERY" title="Дефицит и спрос по дням"/>
     <TrendCharts report={report}/>
    </section>
    <section id="decision">
     <SectionHead n="04" code="DECISION SCIENCE" title="Сколько стоит ошибка" extra={<span className="tag">THRESHOLD {pct(props.threshold)}</span>}/>
     <CostPanel fp={props.fp} fn={props.fn} setFP={props.setFP} setFN={props.setFN} threshold={props.threshold} setThreshold={props.setThreshold} costRows={props.costRows} validationBest={props.validationBest} point={props.point}/>
    </section>
   </>:<AnalystPanel report={report} curve={curve} setCurve={setCurve}/>}
  </div>
 </div>;
}
