import type { RecoveryProfile, RecoveryScope } from '../../api/types';
import type { Supply } from './supplyScenario';
import { formatShort, number, slotTime } from '../../lib/format';

export function SupplyControls({supplies, meanWait, profile, recovery, scope, slot, maxPairs, covered, purchaseClosed, supplyClosed, reserve, carryIn, waitingForPeriod, onChange}:{
  supplies:Supply[]; meanWait:number|null; profile?:RecoveryScope; recovery:RecoveryProfile|null;
  scope:string;slot:number;maxPairs:number;covered:number;purchaseClosed?:number;supplyClosed:number;reserve:number;carryIn:number;waitingForPeriod:boolean;onChange:(rows:Supply[])=>void;
}) {
  const count=supplies.filter(s=>s.enabled).length;
  const arrived=supplies.filter(s=>s.enabled&&s.slot<=slot).length;
  const capacity=supplies.filter(s=>s.enabled&&s.slot<=slot).reduce((n,s)=>n+s.qty,0);
  const update=(i:number,patch:Partial<Supply>)=>onChange(supplies.map((s,j)=>i===j?{...s,...patch}:s));
  return <section className="aw-supplies" aria-label="Сценарные поставки">
    <div className="aw-supply-head">
      <div><h3 title="Ежедневные сценарные пополнения в позициях. Резерв переносится между сутками.">Восстановление наличия</h3>
        <p>{scope}{recovery?' · '+formatShort(recovery.start)+'–'+formatShort(recovery.end):''}{recovery&&recovery.source!=='real'?' · демо':''}</p></div>
      {supplies.length>0&&<button type="button" className="aw-supply-all" onClick={()=>onChange(supplies.map(s=>({...s,enabled:count!==supplies.length})))}>
        {count===supplies.length?'Отключить все':'Включить все'}
      </button>}
    </div>
    {(!recovery || !profile || !profile.hours.some(h=>h.slot===18))&&<p className="aw-supply-note">История для некоторых окон недоступна. Для обновления профиля выполните в engine: <code>python -m scripts.engine recovery</code>. Объём можно задать вручную.</p>}
    <div className="aw-recovery-summary num">
        {profile&&<><span><b>{number(profile.days)}</b> дн. истории</span>
        <span><b>{number(profile.pair_days)}</b> наблюдений</span></>}
        <span title={'Прогноз с начала месяца до выбранного часа: позиция-часы дефицита на ожидаемый эпизод, включая предотвращённые и незавершённые. '+(profile?.mean_wait_hours!=null?'Историческое среднее завершённых эпизодов: '+number(profile.mean_wait_hours,1)+' ч.':'')}>
          <b>{meanWait===null?'—':number(meanWait,1)+' ч'}</b> среднее ожидание · сценарий</span>
      </div>
      <div className="aw-supply-list">
        {supplies.map((s,i)=><div key={s.slot} className="aw-supply-row" data-enabled={s.enabled}>
          <button type="button" role="switch" aria-checked={s.enabled} aria-label={'Учитывать поставку в '+slotTime(s.slot)} className="aw-supply-switch"
            onClick={()=>update(i,{enabled:!s.enabled})}/>
          <div className="aw-supply-info"><b className="num">{slotTime(s.slot)}</b><small>{!s.enabled?'Отключена':s.slot<=slot?'Учтена в сценарии':'Ожидается'}</small></div>
          <label className="aw-supply-qty"><span>Пополнение, поз.</span><input type="number" step={1} min={0} max={maxPairs} value={s.qty} aria-label={'Объём поставки в '+slotTime(s.slot)}
            onChange={e=>update(i,{qty:Math.max(0,Math.min(maxPairs,Math.trunc(Number(e.target.value)||0)))})}/></label>
        </div>)}
      </div>
      <p className="aw-supply-note"><span className="num">{waitingForPeriod ? 'Для переноса резерва необходим месячный прогноз. Пока показан базовый срез.' : <>К {slotTime(slot)}: {arrived} из {count} включённых · {number(capacity)} поз. за день. Перенос с прошлых дней {number(carryIn)} · закрыто {number(covered)} · резерв {number(reserve)} поз.
          {purchaseClosed!==undefined&&<> Из закрытого: закупка <b>{number(purchaseClosed)}</b> · почасовые поставки <b>{number(supplyClosed)}</b> поз.{supplyClosed===0&&reserve>0&&purchaseClosed>0&&<> Неиспользованное пополнение остаётся в резерве.</>}</>}</>}</span>
</p>
  </section>;
}
