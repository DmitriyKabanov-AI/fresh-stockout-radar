import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useId, type PointerEvent } from 'react';
import type { Report } from '../../api/types';
import { CYCLE_SLOTS, type Supply, type NightCoverage } from '../../features/analytics/supplyScenario';
import { formatFull, number, slotTime } from '../../lib/format';
import { Button, Message, Panel, Skeleton } from '../ui';

type MonthDay = {horizon:number; targetDate:string; baseline:number[]; scenario:number[]};

/** Полный месячный график, детальные показатели только выбранного дня и часа. */
export function ShelfDay({ report, slot, onChange, baseline, scenario, covered, supplies, scope, night,
  month, horizon, monthError, retryMonth }: {
  report: Report; slot: number; onChange: (slot: number) => void;
  baseline: number[]; scenario: number[]; covered: number; supplies: Supply[]; scope: string; night:NightCoverage;
  month?:MonthDay[]; horizon:number; monthError?:string; retryMonth:()=>void;
}) {
  const id = useId().replaceAll(':', '');
  const modelSlots=report.day_curve.length;
  const last=CYCLE_SLOTS-1;
  const dayCount=month?.length??0;
  const dayIndex=month?.findIndex(d=>d.horizon===horizon)??-1;
  const totalSlots=Math.max(1,dayCount*CYCLE_SLOTS-1);
  const x = (day:number, hour:number) => (day*CYCLE_SLOTS+hour)*100/totalSlots;
  const peak = Math.max(4, ...baseline, ...scenario, ...(month??[]).flatMap(d=>[...d.baseline,...d.scenario]));
  const step = Math.pow(10, Math.floor(Math.log10(peak / 4)));
  const top = Math.ceil(peak / (4 * step)) * 4 * step;
  const y = (v: number) => 100 - (v / top) * 100;
  const line = (values:number[], day:number) => values.map((v, i) => (i ? 'L' : 'M') + x(day,i) + ' ' + y(v)).join(' ');
  // Не соединяем разные суточные прогнозы: состояние на 23:00 не переносится в 00:00.
  const basePath=month?.map((d,i)=>line(d.baseline,i)).join(' ')??'';
  const scenarioPath=month?.map((d,i)=>line(d.scenario,i)).join(' ')??'';
  const areaPath=month?.map((d,i)=>line(d.scenario,i)+' L'+x(i,last)+' 100 L'+x(i,0)+' 100 Z').join(' ')??'';
  const base=baseline[slot]??0, adjusted=scenario[slot]??0;
  const different=Math.round(base)!==Math.round(adjusted);
  const enabled=supplies.filter(s=>s.enabled&&s.qty>0).sort((a,b)=>a.slot-b.slot);
  const next=enabled.find(s=>s.slot>slot);
  const capacity=enabled.filter(s=>s.slot<=slot).reduce((sum,s)=>sum+s.qty,0);
  const reserve=Math.max(0,capacity-covered);
  const markerX=dayIndex>=0?x(dayIndex,slot):0;
  const edge=markerX<=5?'start':markerX>=95?'end':'center';
  // Выбор дня остаётся только в существующем ползунке горизонта.
  // Клик по подсвеченному дню может, как прежде, выбирать час этого дня.
  function pick(e: PointerEvent<HTMLDivElement>) {
    if(dayIndex<0)return;
    const rect=e.currentTarget.getBoundingClientRect();
    if(!rect.width)return;
    const absolute=Math.max(0,Math.min(totalSlots,Math.round((e.clientX-rect.left)/rect.width*totalSlots)));
    if(Math.floor(absolute/CYCLE_SLOTS)===dayIndex)onChange(absolute%CYCLE_SLOTS);
  }
  const ticks=(month??[]).flatMap((d,i)=>d.horizon===1||d.horizon%5===0||i===dayCount-1?[{...d,i}]:[]);
  return (
    <Panel className="shelf aw-hourly-supply aw-monthly-availability" title="Наличие по часам"
      note={'Дни 1–'+(dayCount||report.holdout?.days||30)+' · 00:00–23:00 каждого дня · В наличии (без группы риска) · '+scope+(night==='full'?' · ночь: историческая оценка':night==='partial'?' · ночь: неполная история':night==='missing'?' · ночной профиль ещё не рассчитан':night==='model'?' · ML на 24 часа':'')}
      action={<div className="time-nav num">
        <Button icon disabled={!slot} aria-label="На час раньше" onClick={()=>onChange(slot-1)}><ChevronLeft size={16}/></Button>
        <b>{slotTime(slot)}</b>
        <Button icon disabled={slot===last} aria-label="На час позже" onClick={()=>onChange(slot+1)}><ChevronRight size={16}/></Button>
      </div>}>
      <div className="aw-hour-legend">
        <span><i className="aw-hour-base"/>Наличие без поставок</span>
        <span><i className="aw-hour-adjusted"/>Наличие с поставками</span>
        <span><i className="aw-hour-delivery"/>Пополнение</span>
      </div>
      {monthError ? <div className="aw-month-feedback"><Message title="Месячный график недоступен" action={<Button onClick={retryMonth}>Повторить</Button>}>{monthError}</Message></div>
        : !month?.length ? <div className="aw-month-feedback" role="status" aria-label="Загрузка графика на весь период"><Skeleton className="h-64"/></div>
        : <div className="plot num aw-supply-plot aw-month-plot" data-days={dayCount} data-points={dayCount*CYCLE_SLOTS}
          aria-label={'Почасовой прогноз наличия на '+dayCount+' дней'}
          onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);pick(e);}}
          onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))pick(e);}}>
        {[0,1,2,3,4].map(t=><div key={t} className="gridline" style={{top:t*25+'%'}}><span>{number(top*(4-t)/4)}</span></div>)}
        {dayIndex>=0&&<div className="aw-month-selected" data-horizon={horizon} style={{left:x(dayIndex,0)+'%',width:(x(dayIndex,last)-x(dayIndex,0))+'%'}}/>}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop stopColor="var(--hour-ok)" stopOpacity=".33"/><stop offset="1" stopColor="var(--hour-ok)" stopOpacity=".025"/></linearGradient></defs>
          <path d={areaPath} fill={'url(#'+id+')'}/>
          <path data-series="baseline" d={basePath} fill="none" stroke="var(--hour-bad)" strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" strokeLinejoin="round" opacity=".92"/>
          <path data-series="scenario" d={scenarioPath} fill="none" stroke="var(--hour-ok)" strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
        </svg>
        {dayIndex>=0&&enabled.map(s=><div className="aw-month-supply-dot" key={s.slot} data-arrived={s.slot<=slot}
          title={'День '+horizon+' · '+slotTime(s.slot)+' · +'+number(s.qty)+' поз.'}
          style={{left:x(dayIndex,s.slot)+'%'}}/>)}
        {dayIndex>=0&&<div className="plot-marker aw-dual-marker" data-edge={edge} style={{left:markerX+'%'}}>
          {different&&<><i className="aw-dot-base" style={{top:y(base)+'%'}}/><b className="aw-label-base" data-separated="true" style={{top:y(base)+'%'}}>{number(base)}</b></>}
          <i className="aw-dot-scenario" style={{top:y(adjusted)+'%'}}/>
          <b className="aw-label-scenario" style={{top:y(adjusted)+'%'}}>{number(adjusted)}</b>
        </div>}
        {ticks.map(({horizon:h,i,targetDate})=><span key={h} title={formatFull(targetDate)} className={'tick '+(h!==1&&h!==dayCount&&h%10!==0?'hidden sm:inline':'')} style={{left:(i===0?0:i===dayCount-1?100:x(i,0))+'%'}}>{h}</span>)}
        <span className="aw-month-axis-label">День прогноза</span>
      </div>}
      <div className="aw-month-detail num"><span>День {horizon} · {formatFull(report.target_date)}</span><b>{slotTime(slot)}</b></div>
      <input type="range" min={0} max={Math.max(0,last)} value={slot} onChange={e=>onChange(Number(e.target.value))}
        aria-label="Время" aria-valuetext={slotTime(slot)+(slot>=modelSlots?(night==='missing'?', ночной профиль недоступен':', ночная историческая оценка'):', прогноз')+' наличия '+number(adjusted)+' позиций без группы риска'} className="shelf-range"
        style={{backgroundSize:(slot*100/last)+'% 5px, 100% 5px'}}/>
      <div className="aw-month-hour-ticks num"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span></div>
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
