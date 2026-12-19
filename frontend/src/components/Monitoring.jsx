import React,{useMemo,useState} from 'react';
import {motion} from 'framer-motion';
import {ResponsiveContainer,BarChart,Bar,CartesianGrid,XAxis,YAxis,Tooltip,Legend} from 'recharts';
import {ExternalLink} from 'lucide-react';
import {Panel,Plot,Bars,fmt,pct,palette} from './ui';
import {labels,featureLabels,stageLabels,splitLabels} from './labels';

const finite=v=>typeof v==='number'&&Number.isFinite(v);
const duration=v=>{
 if(!finite(v)||v<0)return '—';
 if(v<60)return fmt(v,1)+' с';
 const s=Math.round(v);
 const h=Math.floor(s/3600),m=Math.floor((s%3600)/60);
 return [h&&h+' ч',m&&m+' мин',(s%60||!h&&!m)?s%60+' с':''].filter(Boolean).join(' ');
};
const short=v=>finite(v)?v>=1e6?fmt(v/1e6,2)+' млн':v>=1e3?fmt(v/1e3,1)+' тыс.':fmt(v,0):'—';
const metric=(k,v)=>k==='train_sec'?duration(v):fmt(v,k==='n_scored'?0:4);
const lower=new Set(['brier_score','cost_per_1000','log_loss','ece','fpr','fnr','train_sec']);
const cols=['cost_per_1000','roc_auc','average_precision','sensitivity','precision','specificity','npv','mcc','brier_score','brier_skill_score','f05','f2','f05_neg','f2_neg','train_sec'];
const negF=(c,b)=>{if(!c)return null;const den=(1+b*b)*c.tn+b*b*c.fp+c.fn;return den?(1+b*b)*c.tn/den:0;};
const has=(data,keys)=>data.some(r=>keys.some(k=>finite(r[k])));
function Empty({children}){return <div className="chart-empty">{children||'Данные не сохранены в текущем отчёте.'}</div>}
function GroupBars({data,series,x='name',percent=false,height=245}){
 if(!has(data,series.map(s=>s.key)))return <Empty/>;
 return <div className="chart" style={{height}}><ResponsiveContainer width="100%" height="100%"><BarChart data={data} margin={{top:8,right:10,bottom:15,left:0}}>
  <CartesianGrid stroke="var(--line)" strokeDasharray="4 5" vertical={false}/>
  <XAxis dataKey={x} tick={{fill:'var(--muted)',fontSize:10}} minTickGap={8} interval="preserveStartEnd"/>
  <YAxis width={48} domain={percent?[0,Math.max(1,...data.flatMap(r=>series.map(s=>finite(r[s.key])?r[s.key]:0)))]:[0,'auto']} tick={{fill:'var(--muted)',fontSize:10}} tickFormatter={v=>percent?pct(v):fmt(v,1)}/>
  <Tooltip contentStyle={{background:'var(--panel)',border:'1px solid var(--line)',borderRadius:10,color:'var(--text)'}} formatter={v=>percent?pct(v):fmt(v,3)}/>
  {series.length>1&&<Legend wrapperStyle={{fontSize:11}}/>}
  {series.map((s,i)=><Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color||palette[i%palette.length]} radius={[5,5,0,0]} animationDuration={550}/>)}
 </BarChart></ResponsiveContainer></div>
}
function ModelComparison({report}){
 const [sort,setSort]=useState('cost_per_1000'),[active,setActive]=useState('calibrated');
 const models=useMemo(()=>{
  const t=report.timings||{},fit=t['CatBoost classification'],cal=t['Platt calibration'];
  return [
   {id:'calibrated',name:'CatBoost + Платт',short:'С калибровкой',detail:'Используется для прогноза',result:report.classification,train_sec:finite(fit)&&finite(cal)?fit+cal:null},
   {id:'raw',name:'CatBoost',short:'Без калибровки',detail:'Тот же классификатор до калибровки',result:report.uncalibrated,train_sec:finite(fit)?fit:null},
   {id:'baseline',name:'Базовая эвристика',short:'Эвристика',detail:'Дефицит за 7 дней / 16; без обучения',result:report.baseline,train_sec:null}
  ].filter(m=>m.result?.metrics).map(m=>({...m,...m.result.metrics,f05_neg:negF(m.result.confusion,.5),f2_neg:negF(m.result.confusion,2)}));
 },[report]);
 const sorted=[...models].sort((a,b)=>{
  const va=a[sort],vb=b[sort];
  if(!finite(va))return finite(vb)?1:0;
  if(!finite(vb))return -1;
  return lower.has(sort)?va-vb:vb-va;
 });
 const chosen=models.find(m=>m.id===active)||models[0];
 const best=k=>{const values=models.map(m=>m[k]).filter(finite);return values.length?(lower.has(k)?Math.min(...values):Math.max(...values)):null;};
 const curves=useMemo(()=>{
  // Для сравнения кривых не интерполируем и не совмещаем несовпадающие X:
  // отображаем фактические точки выбранного варианта.
  return chosen?.result||{};
 },[chosen]);
 const baseCost=report.baseline?.metrics?.cost_per_1000;
 const t=report.timings||{};
 const timeData=[
  {name:'Классификатор',seconds:t['CatBoost classification']},
  {name:'Регрессор',seconds:t['CatBoost conditional duration']},
  {name:'Калибровка',seconds:t['Platt calibration']}
 ].filter(r=>finite(r.seconds));
 return <>
  <Panel title="Сравнение моделей классификации" sub={`Одинаковая тестовая выборка · ${fmt(report.splits.test.n,0)} наблюдений · порог ${pct(report.cost.threshold)}`} extra={<label className="monitor-sort">Сортировка<select aria-label="Сортировка моделей" value={sort} onChange={e=>setSort(e.target.value)}>{cols.map(k=><option key={k} value={k}>{labels[k]||k}{lower.has(k)?' ↑':' ↓'}</option>)}</select></label>}>
   <div className="table-wrap monitor-table"><table aria-label="Сравнение классификаторов"><thead><tr><th>Модель</th>{cols.map(k=><th key={k} aria-sort={sort===k?(lower.has(k)?'ascending':'descending'):'none'}><button onClick={()=>setSort(k)}>{labels[k]||k}{sort===k?(lower.has(k)?' ↑':' ↓'):''}</button></th>)}</tr></thead><tbody>
    {sorted.map(m=><tr key={m.id} className={chosen?.id===m.id?'model-selected':''}><td><button className={'model-select '+(chosen?.id===m.id?'selected':'')} aria-pressed={chosen?.id===m.id} onClick={()=>setActive(m.id)}><b>{m.name}{m.id==='calibrated'?' ★':''}</b><small>{m.detail}</small></button></td>{cols.map(k=><td key={k} title={finite(m[k])?String(m[k]):'Не измерено / неприменимо'} className={finite(m[k])&&m[k]===best(k)?'best-value':''}>{metric(k,m[k])}{k==='cost_per_1000'&&finite(baseCost)&&baseCost>0&&finite(m[k])&&<small className="cost-delta">{m.id==='baseline'?'точка отсчёта':(m[k]<=baseCost?'−':'+')+pct(Math.abs(m[k]/baseCost-1))}</small>}</td>)}</tr>)}
   </tbody></table></div>
   <p className="muted monitor-note">Зелёным отмечены лучшие измеренные значения. CatBoost до и после калибровки — одна обученная модель; время второй строки не является отдельным обучением. Время калибровки включает вычисление вероятностей. Базовая эвристика не обучается. ★ — модель, используемая для прогноза, не автоматически победитель по каждой метрике.</p>
  </Panel>
  <div className="two monitor-charts">
   <Panel title="Качество классификации" sub="Чем выше, тем лучше"><GroupBars data={models.map(m=>({...m,name:m.short}))} series={[{key:'roc_auc',name:'ROC-AUC'},{key:'average_precision',name:'AP'},{key:'f2',name:'F2'}]} percent/></Panel>
   <Panel title="Точность вероятностей" sub="Чем ниже ошибка, тем лучше"><GroupBars data={models.map(m=>({...m,name:m.short}))} series={[{key:'brier_score',name:'Брайер'},{key:'ece',name:'ECE'}]}/></Panel>
   <Panel title="Время обучения и калибровки" sub="Фактически измеренные этапы; секунды">
    {timeData.length?<Bars data={timeData} k="seconds" name="name" valueLabel="Секунды" height={210}/>:<Empty/>}
    <div className="timing-chips">{timeData.map(r=><span key={r.name}>{r.name} <b>{duration(r.seconds)}</b></span>)}</div>
   </Panel>
   <Panel title="Стоимость ошибок на 1 000 прогнозов" sub="Условные единицы · исходный порог и цены ошибок отчёта">
    <GroupBars data={models.map(m=>({...m,name:m.short}))} series={[{key:'cost_per_1000',name:'Цена ошибок',color:'#f9bc6a'}]}/>
   </Panel>
   <Panel title={`ROC-кривая · ${chosen?.name||'модель'}`} sub="X — доля ложных тревог; Y — полнота"><Plot data={(curves.roc||[]).map(r=>({...r,baseline:r.x}))} x="x" series={[{key:'y',name:'Модель'},{key:'baseline',name:'Случайный прогноз'}]} percent domain={[0,1]}/></Panel>
   <Panel title={`Кривая точность–полнота · ${chosen?.name||'модель'}`} sub="X — полнота; Y — точность"><Plot data={(curves.pr||[]).map(r=>({...r,baseline:curves.prevalence}))} x="x" series={[{key:'y',name:'Модель'},{key:'baseline',name:'Доля дефицита'}]} percent domain={[0,1]}/></Panel>
   <Panel title={`Калибровка · ${chosen?.name||'модель'}`} sub="Прогнозная вероятность и наблюдаемая частота"><Plot data={(curves.calibration||[]).map(r=>({...r,ideal:r.prob}))} x="prob" series={[{key:'actual',name:'Наблюдаемая частота'},{key:'ideal',name:'Идеальная калибровка'}]} percent domain={[0,1]}/></Panel>
   <Panel title="Распределение прогнозных вероятностей" sub={chosen?.name}><GroupBars data={(curves.calibration||[]).map(r=>({...r,name:`${r.bin*10}–${(r.bin+1)*10}%`}))} series={[{key:'n',name:'Число прогнозов'}]}/></Panel>
  </div>
 </>
}
function DailyMonitoring({report}){
 const trend=report.trend||[],drift=(report.drift||[]).map(r=>({...r,check:.25,watch:.1}));
 const splits=Object.keys(splitLabels).map(k=>({name:splitLabels[k],sample:report.splits[k]?.n,total:report.splits[k+'_total']}));
 const regression=[
  {name:'7-дневное среднее',...report.duration_baseline},
  {name:'CatBoost × вероятность',...report.duration},
 ];
 const daily=has(trend,['roc_auc','average_precision','brier_score','mae_hours','cost_per_1000']);
 const driftKeys=['sales_today','oos_today','available_rate7','profile_mean','sales_mean7'];
 return <>
  <Panel title="Регрессия · ожидаемые часы дефицита" sub="Сравнение на одной тестовой выборке; меньше — лучше для MAE, RMSE и WAPE">
   <div className="table-wrap monitor-table regression-table"><table><thead><tr><th>Модель</th>{['mae','rmse','r2','wape','bias','n_scored'].map(k=><th key={k}>{labels[k]}</th>)}</tr></thead><tbody>{regression.map(m=><tr key={m.name}><td>{m.name}</td>{['mae','rmse','r2','wape','bias','n_scored'].map(k=><td key={k}>{k==='wape'?pct(m[k]):metric(k,m[k])}</td>)}</tr>)}</tbody></table></div>
   <div className="two monitor-inline"><GroupBars data={regression} series={[{key:'mae',name:'MAE, ч'},{key:'rmse',name:'RMSE, ч'}]} height={200}/><GroupBars data={regression} series={[{key:'wape',name:'WAPE'}]} percent height={200}/></div>
   <small className="muted">Условный регрессор оценивается только среди случаев дефицита (MAE: {fmt(report.conditional_duration?.mae,3)} ч). Почасовой спрос имеет другую единицу и не сравнивается с часами.</small>
  </Panel>
  <div className="two monitor-charts">
   <Panel title="Важность признаков" sub={`Средний |SHAP| до калибровки · ${fmt(report.model.shap_sample,0)} строк теста`}><Bars data={report.shap.slice(0,12).map(r=>({...r,feature:featureLabels[r.feature]||r.feature}))} valueLabel="Средний |SHAP|" height={345}/><small className="muted">Вклад в логарифм шансов модели, а не причинный эффект.</small></Panel>
   <Panel title="Дрейф признаков · PSI" sub="Относительно обучения; последние точки могут относиться к дню прогноза"><Plot data={drift} series={[...driftKeys.map(k=>({key:k,name:featureLabels[k]})),{key:'watch',name:'0,10 · внимание',color:'#f9bc6a'},{key:'check',name:'0,25 · проверка',color:'#f47e8c'}]} height={345}/><small className="muted">PSI — изменение распределения, не доказательство ухудшения качества. Границы ориентировочные.</small></Panel>
   <Panel title="Факт и прогноз риска по дням" sub="Средняя вероятность и фактическая доля дефицита на тесте"><Plot data={trend} series={[{key:'actual',name:'Факт'},{key:'predicted',name:'Прогноз'}]} percent domain={[0,1]}/></Panel>
   <Panel title="Объём оценённой выборки" sub="Строки теста по датам"><GroupBars data={trend.map(r=>({...r,name:r.date?.slice(5)}))} series={[{key:'n',name:'Наблюдения'}]}/></Panel>
   <Panel title="Длительность дефицита по дням" sub="Среднее число часов на пару магазин × товар"><Plot data={trend} series={[{key:'actual_hours',name:'Факт'},{key:'expected_hours',name:'Прогноз'}]}/></Panel>
   <Panel title="Охват исходных выборок" sub="Число строк до ограничения объёма и после выборки"><GroupBars data={splits} series={[{key:'total',name:'Всего доступно'},{key:'sample',name:'Использовано'}]}/></Panel>
   {daily&&<>
    <Panel title="Качество классификации по дням" sub="Независимый тест; ROC-AUC и AP не вычисляются для дней с одним классом"><Plot data={trend} series={[{key:'roc_auc',name:'ROC-AUC'},{key:'average_precision',name:'AP'},{key:'f1',name:'F1'}]} domain={[0,1]} percent/></Panel>
    <Panel title="Ошибка калибровки по дням" sub="Ошибка Брайера до и после калибровки"><Plot data={trend} series={[{key:'brier_raw',name:'До калибровки'},{key:'brier_score',name:'После калибровки'}]}/></Panel>
    <Panel title="Точность и полнота по дням" sub="Исходный порог отчёта"><Plot data={trend} series={[{key:'precision',name:'Точность'},{key:'recall',name:'Полнота'}]} percent domain={[0,1]}/></Panel>
    <Panel title="Ошибки классификации по дням" sub="Число ложных тревог и пропущенных дефицитов"><Plot data={trend} series={[{key:'fp',name:'Ложные тревоги (FP)'},{key:'fn',name:'Пропуски (FN)'}]}/></Panel>
    <Panel title="MAE часов по дням" sub="Ожидаемые часы и базовое 7-дневное среднее"><Plot data={trend} series={[{key:'mae_hours',name:'Модель'},{key:'mae_baseline',name:'Базовая модель'}]}/></Panel>
    <Panel title="Цена ошибок по дням" sub="На 1 000 прогнозов · исходные цены FP и FN"><Plot data={trend} series={[{key:'cost_per_1000',name:'Стоимость',color:'#f9bc6a'}]}/></Panel>
   </>}
  </div>
  {!daily&&<p className="muted monitor-note">В этом сохранённом отчёте нет ежедневных метрик качества. Для дополнительных шести графиков повторно обучите модели на уже подготовленных признаках через ноутбук 01 или плановый запуск Airflow.</p>}
 </>
}
function SparkCard({report,services}){
 const s=report.spark||{};
 const stages=[...Object.entries(s.timings||{}).map(([k,v])=>({k,v,kind:k.startsWith('ClickHouse')?'Хранилище':'Spark'})),...Object.entries(report.timings||{}).map(([k,v])=>({k,v,kind:k.startsWith('ClickHouse')?'Хранилище':'ML'}))]
  .filter(r=>finite(r.v)&&r.v>=0).sort((a,b)=>b.v-a.v);
 const elapsed=stages.length?stages.reduce((a,r)=>a+r.v,0):null;
 const raw=finite(s.raw_rows)?s.raw_rows:finite(s.daily_rows)&&s.invalid_rows===0?s.daily_rows:null;
 const share=finite(s.daily_rows)&&finite(raw)&&raw>0?s.daily_rows/raw:null;
 const max=Math.max(1,...stages.map(r=>r.v));
 const items=[
  ['Входные строки Parquet',short(raw),raw===s.daily_rows&&!finite(s.raw_rows)?'Восстановлено из проверенных строк: ошибок не было':null],
  ['После проверки',short(s.daily_rows)],['Почасовые строки',short(s.hourly_rows)],
  ['Ядра исполнителя',fmt(s.executor_cores,0)],['Память исполнителя',s.executor_memory||'—'],
  ['Память драйвера',s.driver_memory||'—'],['Параллелизм',fmt(s.default_parallelism,0)],
  ['Разделы shuffle',fmt(s.shuffle_partitions,0)],['Доля валидных данных',pct(share)],
  ['Некорректные строки',fmt(s.invalid_rows,0)],['Ядра рабочих узлов',fmt(s.worker_cores,0)],
  ['Память рабочих узлов',finite(s.worker_memory_mib)?fmt(s.worker_memory_mib/1024,1)+' ГиБ':'—'],
  ['Длительность этапов',duration(elapsed)],['Магазины / товары',`${fmt(s.stores,0)} / ${fmt(s.products,0)}`]
 ];
 return <Panel id="spark" title="Apache Spark · как это считалось" sub="Фактические параметры завершённого расчёта, а не текущие ресурсы сервера" extra={<div className="spark-tags"><span className="tag">{s.mode==='standalone'?'Кластер Standalone':'Режим: '+(s.mode||'—')}</span><span className="tag version">Spark {s.spark_version||'—'}</span></div>}>
  <div className="spark-grid spark-grid-detailed">{items.map(([k,v,h])=><div key={k} title={h||k}><small>{k}</small><b>{v}</b></div>)}</div>
  <div className="spark-stage-heading"><h3>Время выполнения этапов</h3><span className="muted">От самого долгого к короткому</span></div>
  <div className="stages spark-stages">{stages.length?stages.map((r,i)=><div key={r.kind+r.k+i}><span title={stageLabels[r.k]||r.k}><small className={'stage-kind '+r.kind}>{r.kind}</small> {stageLabels[r.k]||r.k}</span><div className="stage-track"><motion.i initial={{width:0}} whileInView={{width:`${100*r.v/max}%`}} transition={{duration:.65,delay:i*.035}} viewport={{once:true}}/></div><b>{duration(r.v)}</b></div>):<Empty/>}</div>
  <p className="muted">Показана сумма сохранённых измеренных этапов Spark, ClickHouse и ML, а не полное время от скачивания до публикации. {s.download_seconds!=null?`Последняя загрузка / возобновление датасета: ${duration(s.download_seconds)} (отдельно).`:''} Прочерки — параметры, не записанные при данном расчёте.</p>
  <div className="pipeline-flow">{['Исходные Parquet','Признаки Spark','CatBoost','ClickHouse','FastAPI','React'].map((k,i)=><React.Fragment key={k}>{i>0&&<span>→</span>}<div>{k}</div></React.Fragment>)}</div>
  <div className="spark-details muted"><span>Приложение: <code>{s.app_id||'—'}</code></span><span>Master: <code>{s.master||'—'}</code></span><span>Каталог данных: <code>/app/data/processed</code></span><span>На драйвер Spark для контроля качества возвращаются агрегаты.</span></div>
  <div className="service-links">{[['Spark Master',services.spark],['Airflow',services.airflow],['JupyterLab',services.jupyter+'/lab'],['ClickHouse',services.ch+'/play']].map(([k,url])=><a href={url} key={k} target="_blank" rel="noreferrer">{k}<ExternalLink size={12}/></a>)}</div>
 </Panel>
}
export default function Monitoring({report,services}){
 return <section id="monitor"><div className="section-line"><div><div className="eyebrow">КАЧЕСТВО И ИСПОЛНЕНИЕ</div><h2>Мониторинг моделей и данных</h2></div><span className="tag">ТЕСТ · {report.splits.test.start}–{report.splits.test.end}</span></div>
  <ModelComparison report={report}/>
  <DailyMonitoring report={report}/>
  <SparkCard report={report} services={services}/>
 </section>
}
