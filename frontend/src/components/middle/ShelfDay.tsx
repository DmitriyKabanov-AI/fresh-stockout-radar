import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useId, useState, type PointerEvent } from 'react';
import type { Report } from '../../api/types';
import { CYCLE_SLOTS, type Supply, type NightCoverage } from '../../features/analytics/supplyScenario';
import { formatFull, number, slotTime } from '../../lib/format';
import { Button, Message, Panel, Skeleton } from '../ui';

type MonthDay = {horizon:number; targetDate:string; baseline:number[]; scenario:number[]};

/** Два масштаба одного прогноза; дата синхронизируется с общим горизонтом. */
export function ShelfDay({ report, slot, onChange, baseline, scenario, covered, supplies, scope, night,
  month, horizon, requestedHorizon, requestedDate, maxDays, onPeriodChange, monthError, retryMonth }: {
  report: Report; slot: number; onChange: (slot: number) => void;
  baseline: number[]; scenario: number[]; covered: number; supplies: Supply[]; scope: string; night:NightCoverage;
  month?:MonthDay[]; horizon:number; requestedHorizon:number; requestedDate:string; maxDays:number;
  onPeriodChange:(day:number,hour:number)=>void; monthError?:string; retryMonth:()=>void;
}) {
  const id = useId().replaceAll(':', '');
  const [mode,setMode]=useState<'month'|'day'>('month');
  const whole=mode==='month';
  const modelSlots=report.day_curve.length;
  const last=CYCLE_SLOTS-1;
  const graphHorizon=whole?requestedHorizon:horizon;
  const graphDate=whole?requestedDate:report.target_date;
  const chartDays:MonthDay[]=whole?(month??[]):[{horizon,targetDate:report.target_date,baseline,scenario}];
  const dayCount=chartDays.length;
  const dayIndex=chartDays.findIndex(d=>d.horizon===graphHorizon);
  const selectedChartDay=chartDays[dayIndex];
  const sliderMax=whole?maxDays*CYCLE_SLOTS-1:last;
  const sliderValue=whole?(requestedHorizon-1)*CYCLE_SLOTS+slot:slot;
  const pending=requestedHorizon!==horizon;
  function selectTime(value:number) {
    const v=Math.max(0,Math.min(sliderMax,Math.round(value)));
    if(whole)onPeriodChange(Math.floor(v/CYCLE_SLOTS)+1,v%CYCLE_SLOTS);
    else onChange(v);
  }
  const totalSlots=Math.max(1,dayCount*CYCLE_SLOTS-1);
  const x = (day:number, hour:number) => (day*CYCLE_SLOTS+hour)*100/totalSlots;
  const peak = Math.max(4, ...baseline, ...scenario, ...chartDays.flatMap(d=>[...d.baseline,...d.scenario]));
  // Удобный масштаб оси: примерно пять делений и небольшой запас над максимумом.
  const targetStep=peak*1.04/5;
  const magnitude=Math.pow(10,Math.floor(Math.log10(targetStep)));
  const step=Math.max(1,Math.round(([1,2,2.5,5,10].find(v=>v*magnitude>=targetStep*.8)??10)*magnitude));
  const top=Math.ceil(peak*1.04/step)*step;
  const gridValues=Array.from({length:Math.round(top/step)+1},(_,i)=>top-i*step);
  const y = (v: number) => 100 - (v / top) * 100;
  const line = (values:number[], day:number) => values.map((v, i) => (i ? 'L' : 'M') + x(day,i) + ' ' + y(v)).join(' ');
  // Не соединяем разные суточные прогнозы: состояние на 23:00 не переносится в 00:00.
  const basePath=chartDays.map((d,i)=>line(d.baseline,i)).join(' ');
  const scenarioPath=chartDays.map((d,i)=>line(d.scenario,i)).join(' ');
  const areaPath=chartDays.map((d,i)=>line(d.scenario,i)+' L'+x(i,last)+' 100 L'+x(i,0)+' 100 Z').join(' ');
  const base=baseline[slot]??0, adjusted=scenario[slot]??0;
  // Маркер двигается сразу по загруженному месяцу; KPI остаются на фактически загруженном срезе.
  const markerBase=selectedChartDay?.baseline[slot];
  const markerAdjusted=selectedChartDay?.scenario[slot];
  const different=markerBase!==undefined&&markerAdjusted!==undefined&&Math.round(markerBase)!==Math.round(markerAdjusted);
  const enabled=supplies.filter(s=>s.enabled&&s.qty>0).sort((a,b)=>a.slot-b.slot);
  const next=enabled.find(s=>s.slot>slot);
  const capacity=enabled.filter(s=>s.slot<=slot).reduce((sum,s)=>sum+s.qty,0);
  const reserve=Math.max(0,capacity-covered);
  const markerX=dayIndex>=0?x(dayIndex,slot):0;
  const edge=markerX<=5?'start':markerX>=95?'end':'center';
  function pick(e: PointerEvent<HTMLDivElement>) {
    if(dayIndex<0)return;
    const rect=e.currentTarget.getBoundingClientRect();
    if(!rect.width)return;
    const absolute=Math.max(0,Math.min(totalSlots,Math.round((e.clientX-rect.left)/rect.width*totalSlots)));
    if(whole) {
      const day=chartDays[Math.floor(absolute/CYCLE_SLOTS)];
      if(day)onPeriodChange(day.horizon,absolute%CYCLE_SLOTS);
    } else onChange(absolute);
  }
  const ticks=chartDays.flatMap((d,i)=>d.horizon===1||d.horizon%5===0||i===dayCount-1?[{...d,i}]:[]);
  const axisTicks=whole?ticks.map(({horizon:h,i,targetDate})=>({
    label:String(h),title:formatFull(targetDate),left:i===0?0:i===dayCount-1?100:x(i,0),
    mobile:h===1||h===dayCount||h%10===0,
  })):[0,3,6,9,12,15,18,21,23].map(hour=>({
    label:slotTime(hour),title:slotTime(hour),left:x(0,hour),mobile:hour%6===0||hour===last,
  }));
  return (
    <Panel className="shelf aw-hourly-supply aw-monthly-availability" title="Наличие по часам"
      note={(whole?'Дни 1–'+maxDays+' · 00:00–23:00 каждого дня':formatFull(report.target_date)+' · 00:00–23:00')+' · В наличии (без группы риска) · '+scope+(night==='full'?' · ночь: историческая оценка':night==='partial'?' · ночь: неполная история':night==='missing'?' · ночной профиль ещё не рассчитан':night==='model'?' · ML на 24 часа':'')}
      action={<div className="time-nav num">
        <Button icon disabled={sliderValue===0} aria-label="На час раньше" onClick={()=>selectTime(sliderValue-1)}><ChevronLeft size={16}/></Button>
        <b>{slotTime(slot)}</b>
        <Button icon disabled={sliderValue===sliderMax} aria-label="На час позже" onClick={()=>selectTime(sliderValue+1)}><ChevronRight size={16}/></Button>
      </div>}>
      <div className="switches aw-period-mode" role="group" aria-label="Масштаб графика">
        <button type="button" aria-pressed={whole} onClick={()=>setMode('month')}>Весь период</button>
        <button type="button" aria-pressed={!whole} onClick={()=>setMode('day')}>Выбранный день</button>
      </div>
      <div className="aw-chart-shell" data-mode={mode}>
      <div className="aw-chart-readout">
        <div className="aw-month-detail num">
          <span>День {graphHorizon} · {formatFull(graphDate)}</span>
          <b>{slotTime(slot)}</b>
        </div>
        <div className="aw-hour-legend" aria-label="Значения выбранного часа">
          <div className="aw-series aw-series-base">
            <i className="aw-hour-base" aria-hidden="true"/><span>Без поставок</span>
            <strong className="aw-label-base num">{markerBase===undefined?'—':number(markerBase)}</strong>
          </div>
          <div className="aw-series aw-series-scenario">
            <i className="aw-hour-adjusted" aria-hidden="true"/><span>С поставками</span>
            <strong className="aw-label-scenario num">{markerAdjusted===undefined?'—':number(markerAdjusted)}</strong>
          </div>
        </div>
      </div>
      <div className="aw-chart-meta"><span>Позиций в наличии</span><span className="aw-chart-supply-key"><i aria-hidden="true"/>Пополнение</span></div>
      {whole&&monthError ? <div className="aw-month-feedback"><Message title="Месячный график недоступен" action={<Button onClick={retryMonth}>Повторить</Button>}>{monthError}</Message></div>
        : !chartDays.length ? <div className="aw-month-feedback" role="status" aria-label="Загрузка графика на весь период"><Skeleton className="h-64"/></div>
        : <div className={'plot num aw-supply-plot '+(whole?'aw-month-plot':'aw-day-plot')} data-days={dayCount} data-points={dayCount*CYCLE_SLOTS}
          aria-label={whole?'Почасовой прогноз наличия на '+dayCount+' дней':'Почасовой прогноз наличия за выбранный день'}
          onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);pick(e);}}
          onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))pick(e);}}>
        {gridValues.map(v=><div key={v} className="gridline" data-zero={v===0} style={{top:y(v)+'%'}}><span>{number(v)}</span></div>)}
        {axisTicks.filter(t=>t.left>0&&t.left<100).map(t=><div key={t.label} className="aw-chart-vguide" style={{left:t.left+'%'}}/>)}
        {whole&&dayIndex>=0&&<div className="aw-month-selected" data-horizon={graphHorizon} style={{left:x(dayIndex,0)+'%',width:(x(dayIndex,last)-x(dayIndex,0))+'%'}}/>}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop stopColor="var(--hour-ok)" stopOpacity=".12"/><stop offset="1" stopColor="var(--hour-ok)" stopOpacity=".01"/></linearGradient></defs>
          {!whole&&<path d={areaPath} fill={'url(#'+id+')'}/>}
          <path data-series="baseline" d={basePath} fill="none" stroke="var(--hour-bad)" strokeWidth={whole?1.3:1.6} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" opacity=".86"/>
          <path data-series="scenario" d={scenarioPath} fill="none" stroke="var(--hour-ok)" strokeWidth={whole?1.65:2.2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round"/>
        </svg>
        {dayIndex>=0&&enabled.map(s=><div className="aw-month-supply-dot" key={s.slot} data-arrived={s.slot<=slot}
          title={'День '+graphHorizon+' · '+slotTime(s.slot)+' · +'+number(s.qty)+' поз.'}
          style={{left:x(dayIndex,s.slot)+'%'}}/>)}
        {dayIndex>=0&&markerBase!==undefined&&markerAdjusted!==undefined&&<div className="plot-marker aw-dual-marker" data-edge={edge} style={{left:markerX+'%'}}>
          {different&&<i className="aw-dot-base" style={{top:y(markerBase)+'%'}}/>}
          <i className="aw-dot-scenario" style={{top:y(markerAdjusted)+'%'}}/>
        </div>}
        {axisTicks.map(t=><span key={t.label} title={t.title} className={'tick '+(!t.mobile?'hidden sm:inline':'')} data-edge={t.left===0?'start':t.left===100?'end':'center'} style={{left:t.left+'%'}}>{t.label}</span>)}
        <span className="aw-month-axis-label">{whole?'День прогноза':'Час суток'}</span>
      </div>}
      <div className="aw-chart-scrubber">
      <input type="range" min={0} max={sliderMax} value={sliderValue} onChange={e=>selectTime(Number(e.target.value))}
        aria-label={whole?'Час периода':'Время'} aria-valuetext={(whole?'День '+requestedHorizon+' · '+formatFull(requestedDate)+' · ':'')+slotTime(slot)+(markerAdjusted===undefined?'':(slot>=modelSlots?(night==='missing'?', ночной профиль недоступен':', ночная историческая оценка'):', прогноз')+' наличия '+number(markerAdjusted)+' позиций без группы риска')} className="shelf-range"
        style={{backgroundSize:(sliderValue*100/sliderMax)+'% 4px, 100% 4px'}}/>
      <div className="aw-month-hour-ticks num">{whole?<><span>День 1</span><span>День {Math.ceil(maxDays/2)}</span><span>День {maxDays}</span></>:<><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span></>}</div>
      </div>
      </div>
      {pending&&<p className="aw-period-pending" role="status">Загрузка выбранного дня · показатели пока за {formatFull(report.target_date)}</p>}
      <div className="aw-hour-stats num" aria-live="polite">
        <div><small>Без поставок</small><strong className="aw-hour-bad-val">{number(base)}</strong></div>
        <div><small>С поставками</small><strong className="aw-hour-ok-val">{number(adjusted)}</strong></div>
        <div><small>Закрыто дефицита</small><strong className="aw-hour-supply-val">{number(covered)}</strong></div>
        <div><small>След. пополнение</small><strong className="aw-hour-next">{next?slotTime(next.slot)+' · +'+number(next.qty):'—'}</strong></div>
      </div>
      <p className="aw-hour-reserve num">К {slotTime(slot)}: пополнение <b>{number(capacity)}</b> · резерв на следующие часы <b>{number(reserve)}</b> поз.</p>
    </Panel>
  );
}
