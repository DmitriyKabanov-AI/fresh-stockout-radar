import type { RecoveryHour, RecoveryProfile, RecoveryScope } from '../../api/types';
import type { Supply } from './supplyScenario';
import { formatShort, number, percent, slotTime } from '../../lib/format';

export function SupplyControls({supplies, typical, profile, recovery, scope, slot, maxPairs, covered, reserve, carryIn, waitingForPeriod, onChange}:{
  supplies:Supply[]; typical:(RecoveryHour|undefined)[]; profile?:RecoveryScope; recovery:RecoveryProfile|null;
  scope:string;slot:number;maxPairs:number;covered:number;reserve:number;carryIn:number;waitingForPeriod:boolean;onChange:(rows:Supply[])=>void;
}) {
  const count=supplies.filter(s=>s.enabled).length;
  const arrived=supplies.filter(s=>s.enabled&&s.slot<=slot).length;
  const capacity=supplies.filter(s=>s.enabled&&s.slot<=slot).reduce((n,s)=>n+s.qty,0);
  const update=(i:number,patch:Partial<Supply>)=>onChange(supplies.map((s,j)=>i===j?{...s,...patch}:s));
  return <section className="aw-supplies" aria-label="Сценарные поставки">
    <div className="aw-supply-head">
      <div><h3>Восстановление наличия</h3>
        <p>{scope}{recovery?' · '+formatShort(recovery.start)+'–'+formatShort(recovery.end):''}{recovery&&recovery.source!=='real'?' · демо':''}</p></div>
      {supplies.length>0&&<button type="button" className="aw-supply-all" onClick={()=>onChange(supplies.map(s=>({...s,enabled:count!==supplies.length})))}>
        {count===supplies.length?'Отключить все':'Включить все'}
      </button>}
    </div>
    {(!recovery || !profile || !typical[3])&&<p className="aw-supply-note">История для некоторых окон недоступна. Для обновления профиля выполните в engine: <code>python -m scripts.engine recovery</code>. Объём можно задать вручную.</p>}
    {profile&&<div className="aw-recovery-summary num">
        <span><b>{number(profile.days)}</b> дн. истории</span>
        <span><b>{number(profile.pair_days)}</b> наблюдений</span>
        {profile.mean_wait_hours!==null&&<span title={'Завершённых эпизодов с известным началом: '+number(profile.complete_episodes)}><b>{number(profile.mean_wait_hours,1)} ч</b> среднее ожидание</span>}
      </div>}
      <div className="aw-supply-list">
        {supplies.map((s,i)=>{const h=typical[i];return <div key={s.slot} className="aw-supply-row" data-enabled={s.enabled}>
          <button type="button" role="switch" aria-checked={s.enabled} aria-label={'Учитывать поставку в '+slotTime(s.slot)} className="aw-supply-switch"
            onClick={()=>update(i,{enabled:!s.enabled})}/>
          <div className="aw-supply-info"><b className="num">{slotTime(s.slot)}</b><small>{!s.enabled?'Отключена':s.slot<=slot?'Учтена в сценарии':'Ожидается'}</small></div>
          <div className="aw-recovery-fact num" title={h&&h.observed>0?number(h.restored)+' переходов 1→0 из '+number(h.previous_deficit)+' случаев предыдущего дефицита':undefined}>
            {h&&h.observed>0?<><b>{number(h.mean_restored,1)} поз./день</b><span>{h.probability===null?'—':percent(h.probability,1)} восстановлений*</span></>:<><b>— поз./день</b><span>Нет наблюдений</span></>}
          </div>
          <label className="aw-supply-qty"><span>Пополнение, поз.</span><input type="number" step={1} min={0} max={maxPairs} value={s.qty} aria-label={'Объём поставки в '+slotTime(s.slot)}
            onChange={e=>update(i,{qty:Math.max(0,Math.min(maxPairs,Math.trunc(Number(e.target.value)||0)))})}/></label>
        </div>})}
      </div>
      <p className="aw-supply-note"><span className="num">{waitingForPeriod ? 'Для переноса резерва необходим месячный прогноз. Пока показан базовый срез.' : <>К {slotTime(slot)}: {arrived} из {count} включённых · {number(capacity)} поз. за день. Перенос с прошлых дней {number(carryIn)} · закрыто {number(covered)} · резерв {number(reserve)} поз.</>}</span>
        * Доля восстановлений среди позиций с дефицитом в предыдущий час. Объём по умолчанию — среднее число переходов 1→0 в указанный час за наблюдавшийся день. Это не подтверждённые поставки; переключатели моделируют дополнительное восстановление сверх базового ML-прогноза. Пополнения повторяются ежедневно. Свободный резерв переносится на следующие сутки, покрытие сохраняется в пределах дефицита той же категории. Если дефицит уменьшается, использованный объём не возвращается в резерв. Это оценка в позициях, фактические остатки и расход в штуках неизвестны.</p>
  </section>;
}
