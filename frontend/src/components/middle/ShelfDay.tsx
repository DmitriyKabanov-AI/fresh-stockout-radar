import { ChevronLeft, ChevronRight, Truck } from 'lucide-react';
import { useId, type PointerEvent } from 'react';
import type { Report } from '../../api/types';
import type { Supply } from '../../features/analytics/supplyScenario';
import { number, slotTime } from '../../lib/format';
import { Button, Panel } from '../ui';

/** Сравнение базового ML-прогноза и условного сценария доп. поставок. */
export function ShelfDay({ report, slot, onChange, baseline, scenario, supplies, scope }: {
  report: Report; slot: number; onChange: (slot: number) => void;
  baseline: number[]; scenario: number[]; supplies: Supply[]; scope: string;
}) {
  const id = useId().replaceAll(':', '');
  const curve = report.day_curve;
  const last = curve.length - 1;
  const peak = Math.max(4, ...baseline);
  const step = Math.pow(10, Math.floor(Math.log10(peak / 4)));
  const top = Math.ceil(peak / (4 * step)) * 4 * step;
  const x = (i: number) => last>0 ? (i * 100) / last : 0;
  const y = (v: number) => 100 - (v / top) * 100;
  const line = (values:number[]) => values.map((v, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(v)).join(' ');
  const base=baseline[slot]??0, adjusted=scenario[slot]??0;
  const different=Math.abs(base-adjusted)>1e-8;
  const next=supplies.find(s=>s.enabled&&s.qty>0&&s.slot>slot);
  const covered=Math.max(0,base-adjusted);
  function pick(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    onChange(Math.max(0, Math.min(last, Math.round(((e.clientX - rect.left) / rect.width) * last))));
  }
  return (
    <Panel className="shelf aw-hourly-supply" title="Дефицит по часам"
      note={'Базовый прогноз и сценарий доп. поставок · '+scope}
      action={<div className="time-nav num">
        <Button icon disabled={!slot} aria-label="На час раньше" onClick={()=>onChange(slot-1)}><ChevronLeft size={16}/></Button>
        <b>{slotTime(slot)}{slot>=18&&<sup> +1</sup>}</b>
        <Button icon disabled={slot===last} aria-label="На час позже" onClick={()=>onChange(slot+1)}><ChevronRight size={16}/></Button>
      </div>}>
      <div className="aw-hour-legend">
        <span><i className="aw-hour-base"/>Базовый ML</span>
        <span><i className="aw-hour-adjusted"/>С доп. поставками</span>
        <span><i className="aw-hour-delivery"/>Поставка</span>
      </div>
      <div className="plot num aw-supply-plot" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);pick(e);}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))pick(e);}}>
        {[0,1,2,3,4].map(t=><div key={t} className="gridline" style={{top:t*25+'%'}}><span>{number(top*(4-t)/4)}</span></div>)}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop stopColor="var(--hour-ok)" stopOpacity=".32"/><stop offset="1" stopColor="var(--hour-ok)" stopOpacity=".02"/></linearGradient></defs>
          <path d={line(scenario)+' L100 100 H0 Z'} fill={'url(#'+id+')'}/>
          <path d={line(baseline)} fill="none" stroke="var(--hour-bad)" strokeWidth="2" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
          <path d={line(scenario)} fill="none" stroke="var(--hour-ok)" strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
        </svg>
        {supplies.filter(s=>s.enabled&&s.qty>0).map(s=><div className="aw-hour-flag" key={s.slot} data-arrived={s.slot<=slot} style={{left:x(s.slot)+'%'}}>
          <span title={'Дополнительная поставка в '+slotTime(s.slot)+' · '+number(s.qty)+' поз. на сеть'}><Truck size={12}/><b>+{number(s.qty)}</b></span><i/>
        </div>)}
        <div className="plot-marker aw-dual-marker" style={{left:x(slot)+'%'}}>
          {different&&<><i className="aw-dot-base" style={{top:y(base)+'%'}}/><b className={'aw-label-base '+(slot>last/2?'on-left':'')} style={{top:y(base)+'%'}}>{number(base)}</b></>}
          <i className="aw-dot-scenario" style={{top:y(adjusted)+'%'}}/>
          <b className={'aw-label-scenario '+(slot>last/2?'on-left':'')} data-separated={different} style={{top:y(adjusted)+'%'}}>{number(adjusted)}</b>
        </div>
        {curve.map((p,i)=>((i%3===0&&last-i>2)||i===last)&&<span key={i} className={'tick '+(i%6&&i!==last?'hidden sm:inline':'')} style={{left:x(i)+'%'}}>{p.label}</span>)}
      </div>
      <input type="range" min={0} max={Math.max(0,last)} value={slot} onChange={e=>onChange(Number(e.target.value))}
        aria-label="Время" aria-valuetext={slotTime(slot)+', ожидается дефицит по '+number(adjusted)+' позициям'} className="shelf-range"
        style={{backgroundSize:x(slot)+'% 5px, 100% 5px'}}/>
      <div className="aw-hour-stats num">
        <div><small>Базовый прогноз</small><strong className="aw-hour-bad-val">{number(base)}</strong></div>
        <div><small>С поставками</small><strong className="aw-hour-ok-val">{number(adjusted)}</strong></div>
        <div><small>Закрыто дефицита</small><strong className="aw-hour-supply-val">{number(covered)}</strong></div>
        <div><small>След. поставка (сеть)</small><strong className="aw-hour-next">{next?slotTime(next.slot)+' · +'+number(next.qty):'—'}</strong></div>
      </div>
    </Panel>
  );
}
