import { Truck } from 'lucide-react';
import type { Supply } from './supplyScenario';
import { number, slotTime } from '../../lib/format';

export function SupplyControls({supplies, slot, maxPairs, onChange}:{
  supplies:Supply[];slot:number;maxPairs:number;onChange:(rows:Supply[])=>void;
}) {
  const count=supplies.filter(s=>s.enabled).length;
  const arrived=supplies.filter(s=>s.enabled&&s.slot<=slot).length;
  const update=(i:number,patch:Partial<Supply>)=>onChange(supplies.map((s,j)=>i===j?{...s,...patch}:s));
  return <section className="aw-supplies" aria-label="Сценарные поставки">
    <div className="aw-supply-head">
      <div><h3><Truck size={17} aria-hidden/> Дополнительные поставки</h3>
        <p>Сценарий для всей сети · объём в позициях, которые можно восстановить</p></div>
      <button type="button" className="aw-supply-all" onClick={()=>onChange(supplies.map(s=>({...s,enabled:count!==supplies.length})))}>
        {count===supplies.length?'Отключить все':'Включить все'}
      </button>
    </div>
    <div className="aw-supply-list">
      {supplies.map((s,i)=><div key={s.slot} className="aw-supply-row" data-enabled={s.enabled}>
        <button type="button" role="switch" aria-checked={s.enabled} aria-label={'Учитывать поставку в '+slotTime(s.slot)} className="aw-supply-switch"
          onClick={()=>update(i,{enabled:!s.enabled})}/>
        <div className="aw-supply-info"><b className="num">{slotTime(s.slot)}</b><small>{!s.enabled?'Отключена':s.slot<=slot?'Учтена в сценарии':'Запланирована'}</small></div>
        <label className="aw-supply-qty"><span>Позиций</span><input type="number" step={1} min={0} max={maxPairs} value={s.qty} aria-label={'Объём поставки в '+slotTime(s.slot)}
          onChange={e=>update(i,{qty:Math.max(0,Math.min(maxPairs,Math.trunc(Number(e.target.value)||0)))})}/></label>
      </div>)}
    </div>
    <p className="aw-supply-note"><span className="num">Учтено к {slotTime(slot)}: {arrived} из {count} включённых · {number(supplies.filter(s=>s.enabled&&s.slot<=slot).reduce((n,s)=>n+s.qty,0))} поз.</span> Реального расписания нет. Начальный объём каждой поставки — 10% прогноза дефицита на конец торгового дня. Объёмы можно изменить; они распределяются пропорционально ожидаемому дефициту категорий. Базовый прогноз и факт не меняются.</p>
  </section>;
}
