import React from 'react';
import {Panel,Bars,fmt,pct} from '../ui';
import {MidChart,Lead,InfoTip,SectionHead,Empty,isNum,pp,signed} from './shared';

const TIPS={
 roc:'Вероятность, что случайный день с дефицитом получит риск выше, чем день без него; 0,5 — случайное угадывание.',
 ap:'Средняя точность тревог по всем уровням полноты; у случайной модели ≈ доле дефицитов.',
 brier:'Средний квадрат ошибки вероятности; меньше — лучше.',
 ece:'Средний разрыв между прогнозной вероятностью и фактической частотой по 10 корзинам.',
 mae:'Средняя абсолютная ошибка в единицах цели; меньше — лучше.',
 rmse:'Корень из средней квадратичной ошибки; сильнее штрафует крупные промахи.',
 psi:'Индекс стабильности распределения относительно train; выше 0,25 — повод проверить данные.',
 shap:'Средний модуль вклада признака в log-odds до калибровки; показывает опору модели, а не причину.',
 masked:'Спрос скрывается в часы наличия и восстанавливается моделью — проверка метода оценки потерь.'
};

function CompareTable({report}){
 const b=report.baseline?.metrics||{},m=report.classification?.metrics||{};
 const rows=[
  {group:'Риск дефицита · эвристика vs CatBoost'},
  {name:'ROC-AUC',tip:TIPS.roc,a:b.roc_auc,b:m.roc_auc,hi:true},
  {name:'Average Precision',tip:TIPS.ap,a:b.average_precision,b:m.average_precision,hi:true},
  {name:'Brier Score',tip:TIPS.brier,a:b.brier_score,b:m.brier_score,hi:false},
  {group:'Часы дефицита · lag mean vs two-stage'},
  {name:'MAE, ч',tip:TIPS.mae,a:report.duration_baseline?.mae,b:report.duration?.mae,hi:false},
  {name:'RMSE, ч',tip:TIPS.rmse,a:report.duration_baseline?.rmse,b:report.duration?.rmse,hi:false},
  {group:'Почасовой спрос · часы наличия vs замаскированные'},
  {name:'MAE спроса',tip:TIPS.masked,a:report.hourly_demand?.mae,b:report.masked_demand?.mae,hi:null}
 ].filter(r=>r.group||isNum(r.a)||isNum(r.b));
 return <table className="mid-compare">
  <thead><tr><th scope="col">Метрика</th><th scope="col" className="num">Базовый уровень</th><th scope="col" className="num">Модель</th><th scope="col" className="num">Δ</th></tr></thead>
  <tbody>{rows.map((r,i)=>{
   if(r.group)return <tr key={'g'+i} className="mid-group"><th colSpan={4} scope="colgroup">{r.group}</th></tr>;
   const d=isNum(r.a)&&isNum(r.b)?r.b-r.a:null;const better=d==null||r.hi==null||d===0?null:(r.hi?d>0:d<0);
   return <tr key={r.name}><td><span className="mid-metric-name">{r.name}<InfoTip label={r.name} text={r.tip}/></span></td><td className="num">{fmt(r.a,4)}</td><td className="num"><b>{fmt(r.b,4)}</b></td><td className={'num mid-delta '+(better==null?'':better?'good':'bad')}>{signed(d)}{better!=null&&<small>{better?' лучше':' хуже'}</small>}</td></tr>;
  })}</tbody>
 </table>;
}

/** Режим «Аналитика»: калибровка, ROC/PR, сравнение с baseline, часы, TreeSHAP, PSI. */
export default function AnalystPanel({report,curve,setCurve}){
 const cls=report.classification||{};const m=cls.metrics||{};const prev=cls.prevalence;
 const calib=(cls.calibration||[]).map(r=>({...r,ideal:r.prob}));
 const curveData=(cls[curve]||[]).map(r=>({...r,baseline:curve==='roc'?r.x:prev}));
 const trend=Array.isArray(report.trend)?report.trend:[];
 const drift=Array.isArray(report.drift)?report.drift:[];
 const shap=Array.isArray(report.shap)?report.shap.slice(0,10):[];
 const psiKeys=['sales_today','oos_today','available_rate7'];
 const psiHigh=drift.filter(r=>psiKeys.some(k=>isNum(r[k])&&r[k]>.25)).length;
 const leadCal=isNum(m.ece)?`Средний разрыв прогнозной вероятности с фактом — ${pp(m.ece)} (ECE)`:'Калибровка: факт против прогнозной вероятности';
 const leadCurve=curve==='pr'?`Average Precision ${fmt(m.average_precision,3)} против случайного уровня ${pct(prev)}`:`ROC-AUC ${fmt(m.roc_auc,3)}; 0,5 соответствует случайному угадыванию`;
 const leadDur=isNum(report.duration?.mae)&&isNum(report.duration_baseline?.mae)?`Модель часов ошибается на ${fmt(report.duration.mae,2)} ч против ${fmt(report.duration_baseline.mae,2)} ч у среднего за прошлые дни`:'Средняя длительность дефицита по парам';
 const leadPsi=!drift.length?'Нет данных дрейфа':psiHigh?`PSI выше 0,25 в ${psiHigh} из ${drift.length} дней — стоит проверить данные`:`Во все ${drift.length} дней PSI ниже порога 0,25`;
 return <section id="monitor">
  <div className="mid-block">
   <SectionHead n="02" code="MODEL DIAGNOSTICS" title="Калибровка и разделяющая способность" extra={<span className="tag">TEST · PREVALENCE {pct(prev)}</span>}/>
   <div className="two">
    <Panel title={<span className="mid-metric-name">Калибровка вероятностей<InfoTip label="ECE" text={TIPS.ece}/></span>} sub="Platt scaling · независимый test">
     <Lead>{leadCal}</Lead>
     <MidChart data={calib} x="prob" xKind="pct" xTitle="Прогноз" series={[{key:'actual',name:'Факт',color:'var(--accent)'},{key:'ideal',name:'Идеальная калибровка',color:'var(--blue)',dash:true}]} y="pct" domain={[0,1]} yLabel="Фактическая доля дефицитов, %" xLabel="Прогнозная вероятность" label={leadCal}/>
     <div className="compare"><span className="mid-metric-name">Brier до калибровки <b>{fmt(report.uncalibrated?.metrics?.brier_score,4)}</b><InfoTip label="Brier Score" text={TIPS.brier}/></span><span>Brier после <b>{fmt(m.brier_score,4)}</b></span></div>
    </Panel>
    <Panel title={<span className="mid-metric-name">ROC / Precision–Recall<InfoTip label={curve==='pr'?'Average Precision':'ROC-AUC'} text={curve==='pr'?TIPS.ap:TIPS.roc}/></span>} sub={`Базовая доля положительных: ${pct(prev)}`} extra={<div className="tabs small" role="group" aria-label="Тип кривой"><button className={curve==='pr'?'active':''} aria-pressed={curve==='pr'} onClick={()=>setCurve('pr')}>PR</button><button className={curve==='roc'?'active':''} aria-pressed={curve==='roc'} onClick={()=>setCurve('roc')}>ROC</button></div>}>
     <Lead>{leadCurve}</Lead>
     <MidChart data={curveData} x="x" xKind="pct" xTitle={curve==='roc'?'FPR':'Recall'} series={[{key:'y',name:curve==='roc'?'TPR':'Precision',color:'var(--accent)'},{key:'baseline',name:'Случайная модель',color:'var(--blue)',dash:true}]} y="pct" domain={[0,1]} yLabel={curve==='roc'?'True positive rate, %':'Precision, %'} xLabel={curve==='roc'?'False positive rate':'Recall'} label={leadCurve}/>
    </Panel>
   </div>
  </div>
  <div className="mid-block">
   <SectionHead n="03" code="BASELINES" title="Сравнение с базовыми моделями"/>
   <div className="two">
    <Panel title="Базовый уровень vs модель" sub="Одинаковый holdout; почасовой спрос — только часы наличия">
     <Lead>{isNum(m.roc_auc)&&isNum(report.baseline?.metrics?.roc_auc)?`CatBoost ${m.roc_auc>=report.baseline.metrics.roc_auc?'выше':'ниже'} эвристики по ROC-AUC на ${fmt(Math.abs(m.roc_auc-report.baseline.metrics.roc_auc),3)}`:'Сравнение с эвристикой'}</Lead>
     <CompareTable report={report}/>
     <small className="muted">Δ = модель − базовый уровень. Для спроса Δ показывает, насколько выросла ошибка на скрытых часах; это проверка метода, а не соревнование моделей.</small>
    </Panel>
    <Panel title="Длительность дефицита" sub="Среднее по парам · 06:00–22:00 · только test">
     <Lead>{leadDur}</Lead>
     <MidChart data={trend} series={[{key:'actual_hours',name:'Факт',color:'var(--accent)'},{key:'expected_hours',name:'Ожидаемые часы (E[H])',color:'var(--blue)',dash:true}]} y="hours" digits={2} domain={[0,'auto']} yLabel="Часов без товара на пару" xLabel="Дата" label={leadDur}/>
    </Panel>
   </div>
  </div>
  <div className="mid-block">
   <SectionHead n="04" code="MODEL OBSERVABILITY" title="Объяснимость и дрейф"/>
   <div className="two">
    <Panel title={<span className="mid-metric-name">TreeSHAP<InfoTip label="SHAP" text={TIPS.shap}/></span>} sub={`Среднее |SHAP|, raw log-odds · ${fmt(report.model?.shap_sample,0)} test строк`}>
     {shap.length?<><Lead>Сильнее всего прогноз опирается на «{shap[0].feature}»</Lead><Bars data={shap}/><small className="muted">SHAP описывает поведение модели, а не причины дефицита.</small></>:<Empty title="Нет данных SHAP">В отчёте отсутствует report.shap.</Empty>}
    </Panel>
    <Panel title={<span className="mid-metric-name">Population Stability Index<InfoTip label="PSI" text={TIPS.psi}/></span>} sub="Train → день test / прогноз. PSI > 0,25 — сигнал проверки.">
     <Lead>{leadPsi}</Lead>
     <MidChart data={drift} series={[{key:'sales_today',name:'Продажи',color:'var(--accent)'},{key:'oos_today',name:'Дефицит',color:'var(--blue)'},{key:'available_rate7',name:'Спрос/час',color:'var(--amber)'}]} refY={[{y:.25,color:'var(--red)',legend:'Порог 0,25'}]} y="num" digits={3} domain={[0,'auto']} yLabel="PSI" xLabel="Дата" label={leadPsi}/>
     <small className="muted">PSI — мониторинг распределений, не доказательство падения качества.</small>
    </Panel>
   </div>
  </div>
 </section>;
}
