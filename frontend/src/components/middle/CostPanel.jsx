import React from 'react';
import {Panel,fmt,pct} from '../ui';
import {MidChart,Lead,Empty,isNum} from './shared';

/** What-if: цена лишней проверки (FP) и пропущенного дефицита (FN), порог, итог на test и 4 плитки confusion matrix. */
export default function CostPanel({fp,fn,setFP,setFN,threshold,setThreshold,costRows,validationBest,point}){
 const theory=fp+fn?fp/(fp+fn):null;
 const recall=point?point.tp/(point.tp+point.fn||1):null;
 const precision=point?point.tp/(point.tp+point.fp||1):null;
 return <div className="two">
  <Panel title="Сколько стоит ошибка" sub="Условные единицы. Лучший порог подбирается на validation, результат считается на test.">
   <div className="cost-inputs">
    <label>Цена лишней проверки<input type="number" min="0" value={fp} aria-describedby="mid-fp-hint" onChange={e=>{setFP(Math.max(0,+e.target.value));setThreshold(null)}}/><small id="mid-fp-hint" className="mid-hint">Тревога была, а товар остался на полке</small></label>
    <label>Цена пропущенного дефицита<input type="number" min="0" value={fn} aria-describedby="mid-fn-hint" onChange={e=>{setFN(Math.max(0,+e.target.value));setThreshold(null)}}/><small id="mid-fn-hint" className="mid-hint">Тревоги не было, а товар закончился</small></label>
   </div>
   <div className="cost-result">
    <div><small>Теоретический порог</small><strong>{theory==null?'—':pct(theory)}</strong></div>
    <div><small>Лучший на validation</small><strong>{fp+fn&&validationBest?pct(validationBest.threshold):'—'}</strong></div>
    <button disabled={(!fp&&!fn)||!validationBest} onClick={()=>setThreshold(validationBest.threshold)}>Применить лучший порог</button>
   </div>
   <label className="slider-label">Порог решения: выше — «проверить» <b>{pct(threshold)}</b><input type="range" min="0" max="1" step=".01" value={threshold} aria-label="Порог решения" aria-valuetext={pct(threshold)} onChange={e=>setThreshold(+e.target.value)}/></label>
   {point?<>
    <Lead>При пороге {pct(threshold)}: лишних проверок — {fmt(point.fp,0)}, пропущенных дефицитов — {fmt(point.fn,0)}, итоговая стоимость — {fmt(point.cost,1)}</Lead>
    <MidChart data={costRows} x="threshold" xKind="pct" xTitle="Порог" series={[{key:'cost',name:'Стоимость на test',color:'var(--amber)'}]} refX={[{key:'cur',x:point.threshold,color:'var(--accent)',legend:'Текущий порог'},...(validationBest?[{key:'val',x:validationBest.threshold,color:'var(--blue)',legend:'Лучший на validation'}]:[])]} y="num" digits={1} height={180} yLabel="Стоимость, усл. ед." xLabel="Порог решения" label="Стоимость ошибок в зависимости от порога"/>
   </>:<Empty title="Нет сетки порогов">В отчёте отсутствует threshold_sweep.</Empty>}
   <small className="muted">Матрица test — ближайший шаг сетки 0,01. Сетка не используется для подбора на test.</small>
  </Panel>
  <Panel title="Что получится на тесте" sub={point?`Тестовая выборка · порог сетки ${pct(point.threshold)}`:'Тестовая выборка'}>
   {point?<>
    <Lead>Модель находит {pct(recall)} дефицитов; из всех тревог подтверждается {pct(precision)}</Lead>
    <div className="mid-matrix-axis" aria-hidden="true"><span/><span>Модель: «всё в порядке»</span><span>Модель: «проверить»</span></div>
    <div className="mid-matrix-wrap">
     <div className="mid-matrix-rows" aria-hidden="true"><span>Дефицита не было</span><span>Дефицит был</span></div>
     <div className="matrix">
      <div className="tn"><small>Верно спокойно</small><strong>{fmt(point.tn,0)}</strong><span className="mid-tile-note">Без тревоги, товар был · TN</span></div>
      <div className="fp"><small>Лишняя проверка</small><strong>{fmt(point.fp,0)}</strong><span className="mid-tile-note">Тревога зря · FP × {fmt(fp,2)}</span></div>
      <div className="fn"><small>Пропущенный дефицит</small><strong>{fmt(point.fn,0)}</strong><span className="mid-tile-note">Товар закончился без тревоги · FN × {fmt(fn,2)}</span></div>
      <div className="tp"><small>Найден дефицит</small><strong>{fmt(point.tp,0)}</strong><span className="mid-tile-note">Тревога подтвердилась · TP</span></div>
     </div>
    </div>
    <div className="cost-result"><div><small>Итоговая стоимость test</small><strong>{fmt(point.cost,1)}</strong></div><div><small>Найдено дефицитов (recall)</small><strong>{isNum(recall)?pct(recall):'—'}</strong></div></div>
   </>:<Empty title="Нет данных матрицы">Матрица ошибок появится после публикации threshold_sweep.</Empty>}
  </Panel>
 </div>;
}
