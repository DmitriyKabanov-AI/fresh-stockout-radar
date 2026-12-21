import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useId, type CSSProperties, type PointerEvent } from 'react';
import type { Report } from '../../api/types';
import { CYCLE_SLOTS, type Supply } from '../../features/analytics/supplyScenario';
import { number, slotTime } from '../../lib/format';
import { Button, Panel } from '../ui';

/** Сравнение базового ML-прогноза и условного сценария доп. поставок. */
export function ShelfDay({ report, slot, onChange, baseline, scenario, supplies, scope }: {
  report: Report; slot: number; onChange: (slot: number) => void;
  baseline: number[]; scenario: number[]; supplies: Supply[]; scope: string;
}) {
  const id = useId().replaceAll(':', '');
  const modelSlots=report.day_curve.length;
  const last=CYCLE_SLOTS-1;
  const curve=Array.from({length:CYCLE_SLOTS},(_,slot)=>({slot,label:slotTime(slot)}));
  const hasNightExtension=modelSlots>0&&modelSlots<CYCLE_SLOTS;
  const peak = Math.max(4, ...baseline);
  const step = Math.pow(10, Math.floor(Math.log10(peak / 4)));
  const top = Math.ceil(peak / (4 * step)) * 4 * step;
  const x = (i: number) => last>0 ? (i * 100) / last : 0;
  const y = (v: number) => 100 - (v / top) * 100;
  const line = (values:number[]) => values.map((v, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(v)).join(' ');
  const base=baseline[slot]??0, adjusted=scenario[slot]??0;
  const different=Math.round(base)!==Math.round(adjusted);
  const covered=Math.max(0,Math.round(base)-Math.round(adjusted));
  const enabled=supplies.filter(s=>s.enabled&&s.qty>0).sort((a,b)=>a.slot-b.slot);
  const next=enabled.find(s=>s.slot>slot);
  const capacity=enabled.filter(s=>s.slot<=slot).reduce((sum,s)=>sum+s.qty,0);
  const reserve=Math.max(0,capacity-covered);
  // Соседние часы получают разные дорожки подписей, чтобы объёмы не перекрывались.
  const lanes:number[]=[];
  const flags=enabled.map(s=>{
    let lane=lanes.findIndex(prev=>s.slot-prev>=Math.max(3,Math.ceil(last*.35)));
    if(lane===-1)lane=lanes.length;
    lanes[lane]=s.slot;
    return {...s,lane};
  });
  const edge=(i:number)=>i<=1?'start':i>=last-1?'end':'center';
  function pick(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    onChange(Math.max(0, Math.min(last, Math.round(((e.clientX - rect.left) / rect.width) * last))));
  }
  return (
    <Panel className="shelf aw-hourly-supply" title="Дефицит по часам"
      note={'Цикл 06:00–05:00 (+1 день), в позициях · '+scope}
      action={<div className="time-nav num">
        <Button icon disabled={!slot} aria-label="На час раньше" onClick={()=>onChange(slot-1)}><ChevronLeft size={16}/></Button>
        <b>{slotTime(slot)}{slot>=18&&<sup> +1</sup>}</b>
        <Button icon disabled={slot===last} aria-label="На час позже" onClick={()=>onChange(slot+1)}><ChevronRight size={16}/></Button>
      </div>}>
      <div className="aw-hour-legend">
        <span><i className="aw-hour-base"/>Прогноз без поставок</span>
        <span><i className="aw-hour-adjusted"/>Прогноз с поставками</span>
        <span><i className="aw-hour-delivery"/>Объём пополнения</span>
      </div>
      <div className="plot num aw-supply-plot" style={{'--flag-lanes':Math.max(1,lanes.length)} as CSSProperties}
        onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);pick(e);}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))pick(e);}}>
        {[0,1,2,3,4].map(t=><div key={t} className="gridline" style={{top:t*25+'%'}}><span>{number(top*(4-t)/4)}</span></div>)}
        {hasNightExtension&&<div className="aw-night-zone" style={{left:x(modelSlots-1)+'%'}} title="После последнего часа ML — условное продолжение без новых дефицитов"/>}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop stopColor="var(--hour-ok)" stopOpacity=".33"/><stop offset="1" stopColor="var(--hour-ok)" stopOpacity=".025"/></linearGradient></defs>
          <path d={line(scenario)+' L100 100 H0 Z'} fill={'url(#'+id+')'}/>
          <path d={line(baseline)} fill="none" stroke="var(--hour-bad)" strokeWidth="2" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" opacity=".92"/>
          <path d={line(scenario)} fill="none" stroke="var(--hour-ok)" strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
        </svg>
        {flags.map(s=><div className="aw-hour-flag" key={s.slot} data-arrived={s.slot<=slot} data-edge={edge(s.slot)}
          style={{left:x(s.slot)+'%','--flag-lane':s.lane} as CSSProperties}>
          <span title={'Сценарное пополнение в '+slotTime(s.slot)+' · '+number(s.qty)+' поз.'}>+{number(s.qty)}</span><i/>
        </div>)}
        <div className="plot-marker aw-dual-marker" data-edge={edge(slot)} style={{left:x(slot)+'%'}}>
          {different&&<><i className="aw-dot-base" style={{top:y(base)+'%'}}/><b className="aw-label-base" style={{top:y(base)+'%'}}>{number(base)}</b></>}
          <i className="aw-dot-scenario" style={{top:y(adjusted)+'%'}}/>
          <b className="aw-label-scenario" data-separated={different} data-low={y(adjusted)>91} style={{top:y(adjusted)+'%'}}>{number(adjusted)}</b>
        </div>
        {curve.map((p,i)=>((i%3===0&&last-i>2)||i===last)&&<span key={i} className={'tick '+(i%6&&i!==last?'hidden sm:inline':'')} style={{left:x(i)+'%'}}>{p.label}{i===18&&<sup>+1</sup>}</span>)}
      </div>
      <input type="range" min={0} max={Math.max(0,last)} value={slot} onChange={e=>onChange(Number(e.target.value))}
        aria-label="Время" aria-valuetext={slotTime(slot)+(slot>=18?' (+1 день)':'')+(slot>=modelSlots?', ночной сценарий':', прогноз')+' дефицита по '+number(adjusted)+' позициям'} className="shelf-range"
        style={{backgroundSize:x(slot)+'% 5px, 100% 5px'}}/>
      <div className="aw-hour-stats num" aria-live="polite">
        <div><small>Без поставок</small><strong className="aw-hour-bad-val">{number(base)}</strong></div>
        <div><small>С поставками</small><strong className="aw-hour-ok-val">{number(adjusted)}</strong></div>
        <div><small>Закрыто дефицита</small><strong className="aw-hour-supply-val">{number(covered)}</strong></div>
        <div><small>След. пополнение</small><strong className="aw-hour-next">{next?slotTime(next.slot)+(next.slot>=18?' (+1)':'')+' · +'+number(next.qty):'—'}</strong></div>
      </div>
      <p className="aw-hour-reserve num">К {slotTime(slot)}{slot>=18?' (+1 день)':''}: пополнение <b>{number(capacity)}</b> · резерв на следующие часы <b>{number(reserve)}</b> поз.</p>
      {hasNightExtension&&<p className="aw-night-note"><i aria-hidden="true"/>После {slotTime(modelSlots-1)} — сценарное продолжение до 05:00: без новых прогнозов дефицита, с учётом пополнения в 00:00.</p>}
    </Panel>
  );
}
