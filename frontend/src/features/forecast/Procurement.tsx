import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, Download, PackagePlus, Search, Store, Target, TrendingDown } from 'lucide-react';
import type { ProcurementRow } from './procurement';
import { allocateScenarioOrders, baseOrderAmount, ordinaryOrderAmount, orderAmountForPercent, orderPercentForAmount, planOrders, summarize } from './procurement';
import type { Report, ScenarioResult } from '../../api/types';
import { Button, Field, Panel } from '../../components/ui';
import { cityName, formatFull, number, percent } from '../../lib/format';
import { downloadRiskExcel } from '../risks/riskExcel';

type Sort='suggested'|'loss'|'risk'|'demand';
const PAGE=20;
function Quantity({label,value,onCommit}:{label:string;value:number|undefined;onCommit:(value:number)=>void}) {
  const [draft,setDraft]=useState(value===undefined?'':String(value));
  useEffect(()=>setDraft(value===undefined?'':String(value)),[value]);
  return <input className="field fp-quantity" type="number" min="0" step="0.01" aria-label={label}
    value={draft} placeholder="0" onChange={e=>setDraft(e.target.value)}
    onBlur={()=>{const number=Number(draft);const next=Number.isFinite(number)?Math.max(0,number):0;setDraft(next?String(next):'');onCommit(next);}}
    onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur();}}/>;
}
export function Procurement({rows,report,result,reserve,setReserve,confirmed,setConfirmed}:{rows:ProcurementRow[];report:Report;result:ScenarioResult;reserve:number;setReserve:(n:number)=>void;confirmed:Record<string,number>;setConfirmed:React.Dispatch<React.SetStateAction<Record<string,number>>>}) {
  const [onlyAlerts,setOnlyAlerts]=useState(false);
  const [risk,setRisk]=useState(0);
  const alertRisk=Math.round(result.threshold*1000)/1000;
  const minRisk=onlyAlerts?result.threshold:risk;
  const [search,setSearch]=useState('');
  const [sort,setSort]=useState<Sort>('suggested');
  const [store,setStore]=useState<number|undefined>();
  const [page,setPage]=useState(0);
  const [orderDraft,setOrderDraft]=useState<string|undefined>();
  const planned=useMemo(()=>planOrders(rows,0,confirmed),[rows,confirmed]);
  // The dropdown includes every store in the applied ML scope, even if a local risk filter excludes it.
  const stores=useMemo(()=>[...new Set(rows.map(r=>r.store))].sort((a,b)=>a-b),[rows]);
  const selection=useMemo(()=>planned.filter(r=>r.risk>=minRisk && (store===undefined||store===r.store)&&(!search.trim()||[String(r.store),String(r.product), 'магазин '+r.store,'товар '+r.product].some(s=>s.includes(search.trim().toLowerCase())))),[planned,minRisk,store,search]);
  const base=useMemo(()=>baseOrderAmount(selection),[selection]);
  const ordinary=useMemo(()=>ordinaryOrderAmount(selection),[selection]);
  const automaticOrder=orderAmountForPercent(ordinary,reserve);
  const orderAmount=base>0?(orderDraft===undefined||orderDraft===''?automaticOrder:Math.round(Math.max(0,Number(orderDraft)||0)*100)/100):0;
  const effectiveReserve=ordinary?orderPercentForAmount(ordinary,orderAmount):0;
  const rangeMax=Math.max(50,Math.ceil((Math.max(effectiveReserve,reserve)-1e-8)/50)*50);
  const reserveText=ordinary?(effectiveReserve>0.005?'+':'')+number(effectiveReserve,2)+'%':'—';
  const filtered=useMemo(()=>allocateScenarioOrders(selection,orderAmount).sort((a,b)=>(sort==='suggested'?b.ordered-a.ordered:b[sort]-a[sort])||a.store-b.store||a.product-b.product),[selection,orderAmount,sort]);
  // One selection for the KPI, coverage, calculation, table and Excel, before pagination.
  const totals=useMemo(()=>summarize(filtered),[filtered]);
  const scenario=useMemo(()=>filtered.reduce((a,r)=>({
    ordered:a.ordered+r.ordered, closed:a.closed+r.closed, after:a.after+r.after,
    reserve:a.reserve+r.reserveAfter, count:a.count+Number(r.ordered>0)
  }),{ordered:0,closed:0,after:0,reserve:0,count:0}),[filtered]);
  // Preserve the actual shortage if another SKU has a surplus. Only a
  // fully covered selection switches the balance display to the reserve.
  const hasShortage=scenario.after>1e-8;
  const hasReserve=Math.round(scenario.reserve*100)>0;
  const showReserve=!hasShortage&&hasReserve;
  const balanceClass=hasShortage?'text-beet':showReserve?'fp-text-reserve':'text-leaf';
  const balanceValue=showReserve?scenario.reserve:scenario.after;
  const selectedStores=useMemo(()=>new Set(filtered.map(r=>r.store)).size,[filtered]);
  const orderStores=useMemo(()=>new Set(filtered.filter(r=>r.ordered>0).map(r=>r.store)).size,[filtered]);
  const maxPage=Math.max(0,Math.ceil(filtered.length/PAGE)-1);
  const safePage=Math.min(page,maxPage);
  const exportPlan=()=>downloadRiskExcel('purchase-plan_'+result.target_date+'_uplift-'+(ordinary?effectiveReserve.toFixed(2)+'pct':'na'),[
    ['Дата','Город ID','Магазин ID','Товар ID','Учтено, норм. ед.','Риск','Ориентир начала','Спрос, норм. ед.','Потери, норм. ед.','Доп. заказ, норм. ед.'],
    ...filtered.map(r=>[r.date,r.city,r.store,r.product,r.confirmed,r.risk,r.risk>=result.threshold?r.onset:null,r.demand,r.loss,r.ordered])
  ]);
  const served=Math.max(0,totals.demand-totals.loss);
  const denom=served+totals.loss;
  const before=denom?(served+totals.covered)/denom:0;
  const after=denom?(served+totals.covered+scenario.closed)/denom:0;
  const coverage=[
    {label:'Базовый прогноз и учтённое пополнение',value:served+totals.covered,color:'var(--s1)'},
    {label:'Закроет новый заказ',value:scenario.closed,color:'var(--s3)'},
    {label:'Останется незакрыто',value:scenario.after,color:'var(--s4)'}
  ];
  return <>
    <section className="fp-order-summary" aria-label="Сводка закупок">
      <div className="fp-order-intro">
        <div><span className="fp-eyebrow"><PackagePlus size={16}/> План пополнения · {formatFull(result.target_date)}</span>
        <h2>План закупок и покрытие спроса</h2>
        <p>Выбранные сутки · {number(filtered.length)} из {number(rows.length)} позиций по текущим фильтрам.</p></div>
        <a href="#forecast-orders" className="fp-jump">К списку закупок <ArrowDown size={16}/></a>
      </div>
      <div className="fp-order-kpis num" aria-live="polite">
        <div><span><PackagePlus size={16}/> Планируемый заказ</span><strong className="text-leaf">{number(scenario.ordered,2)}</strong><small>норм. ед. · {number(scenario.count)} позиций</small></div>
        <div><span><TrendingDown size={16}/> {showReserve?'Резерв сверх спроса':'Остаточный дефицит'}</span><strong className={balanceClass}>{number(balanceValue,2)}</strong><small>{showReserve?'норм. ед. · дефицит закрыт':<>из {number(totals.loss,2)} норм. ед. по ML</>}</small></div>
        <div><span><Target size={16}/> Спрос на дату</span><strong>{number(totals.demand,2)}</strong><small>норм. ед. · {number(filtered.length)} пар</small></div>
        <div><span><Store size={16}/> Магазины к пополнению</span><strong>{number(orderStores)}</strong><small>из {number(selectedStores)} в выборке</small></div>
      </div>
      <div className="fp-order-body">
        <section className="fp-order-controls" aria-label="Условия заказа">
          <h3>Условия заказа</h3>
          <Field label={'Доп. закупка к обычному объёму · '+reserveText}>
            <input type="range" min="0" max={rangeMax} step="any" className="plain-range" value={effectiveReserve} disabled={!base||!ordinary}
              onChange={e=>{setOrderDraft(undefined);setReserve(Number(e.target.value));}}/>
          </Field>
          <div className="fp-scale"><span>0% · обычная закупка</span><span>+{rangeMax}%</span></div>
          <div className="fp-plan-volume">
            <label htmlFor="fp-order-limit">Дополнительный заказ, норм. ед.</label>
            <div className="fp-order-limit-row">
              <input id="fp-order-limit" className="field num" type="number" min="0" step="0.01" disabled={!base}
                value={orderDraft!==undefined&&base?orderDraft:String(orderAmount)}
                onChange={e=>{const v=e.target.value;if(v===''||Number.isFinite(Number(v))&&Number(v)>=0)setOrderDraft(v);}}
                onBlur={()=>{if(orderDraft!==undefined)setOrderDraft(orderDraft===''?undefined:String(orderAmount));}}/>
              <Button onClick={()=>{setReserve(ordinary?orderPercentForAmount(ordinary,base):0);setOrderDraft(ordinary?undefined:String(base));}} disabled={!base||Math.abs(orderAmount-base)<.005} title="Рассчитать доп. заказ для закрытия дефицита">Авто</Button>
            </div>
            <small>{!ordinary?'Нет расчётного обычного объёма для процента.':!base?'Дополнительное пополнение не требуется.':<>Обычный объём (оценка): <b className="num">{number(ordinary,2)} норм. ед.</b> · всего с доп. заказом: <b className="num">{number(ordinary+orderAmount,2)}</b></>}</small>
          </div>
          <div className="fp-math num" aria-live="polite">
            <div><span>Уже учтено пополнений</span><b>{number(totals.confirmed,2)}</b></div>
            <div><span>Дефицит до нового заказа</span><b>{number(totals.remaining,2)}</b></div>
            <div className="fp-math-total"><span>Доп. заказ для закрытия дефицита</span><b>{number(base,2)}</b></div>
          </div>
        </section>
        <section className="fp-order-effect" aria-label="Эффект планируемого заказа" aria-live="polite">
          <h3>После планируемого заказа</h3>
          <div className="fp-effect-kpis num">
            <div><span>{showReserve?'Резерв после покрытия':'Останется дефицита'}</span><strong className={balanceClass}>{number(balanceValue,2)}</strong><small>норм. ед.</small></div>
            <div><span>Закрыто новым заказом</span><strong className="text-leaf">{number(scenario.closed,2)}</strong><small>норм. ед.</small></div>
            <div><span>Останется резерв</span><strong className={hasReserve?'fp-text-reserve':undefined}>{number(scenario.reserve,2)}</strong><small>норм. ед.</small></div>
          </div>
          <div className="fp-coverage num" aria-label="Покрытие ожидаемого спроса">
            <div className="fp-coverage-top"><b>Покрытие спроса</b><strong>{denom?percent(before,1)+' → '+percent(after,1):'—'}</strong></div>
            <div className="fp-coverage-track">{coverage.map(c=><i key={c.label} style={{width:denom?100*c.value/denom+'%':'0%',background:c.color}}/>)}</div>
            {coverage.map(c=><div className="fp-coverage-legend" key={c.label}><i style={{background:c.color}}/><span>{c.label}</span><b>{number(c.value,2)}</b></div>)}
          </div>
          <div className="fp-effect-status" data-short={hasShortage} data-reserve={showReserve}>
            {!filtered.length?'Нет позиций в выборке.':hasShortage?<>Для закрытия ожидаемого дефицита требуется ещё <b>{number(scenario.after,2)} норм. ед.</b></>:<>Ожидаемый дефицит закрывается. {showReserve?<>Резерв сверх спроса — <b>{number(scenario.reserve,2)} норм. ед.</b></>:'Дополнительного резерва нет.'}</>}
          </div>
          <p className="fp-effect-note">Недостача до полного покрытия: <b className="num">{number(Math.max(0,base-scenario.ordered),2)} норм. ед.</b></p>
        </section>
      </div>
      <div className="fp-order-notes">
        <details className="fp-formula"><summary>Как рассчитывается объём?</summary><p>Обычная закупка — оценка объёма спроса, обеспеченного базовым ML-прогнозом (спрос минус ожидаемые потери). Реальные закупки в датасете отсутствуют. Доп. заказ равен обычному объёму × процент / 100; при 0% новой закупки сверх обычной нет. Учтённые пополнения и распределение по товарам рассчитываются как раньше: сначала закрывается дефицит, затем формируется резерв. Остаток одной пары не закрывает дефицит другой. Прогноз ML не меняется.</p></details>
      </div>
    </section>
    <div className="fp-proc-grid">
    <Panel id="forecast-orders" title="План закупок по магазинам и товарам"
      note="Куда направить дополнительный объём. Укажите подтверждённые пополнения сверх базового прогноза и нажмите Enter."
      action={<Button variant="primary" disabled={!filtered.length} onClick={exportPlan}><Download size={16}/> Скачать Excel</Button>}>
      <div className="fp-table-tools">
        <label className="fp-search"><Search size={16}/><input aria-label="Поиск по магазину или товару" placeholder="Магазин или товар, ID" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label>
        <select className="field" aria-label="Магазин плана закупок" value={store??''} onChange={e=>{setStore(e.target.value===''?undefined:Number(e.target.value));setPage(0);}}><option value="">Все магазины</option>{stores.map(id=><option key={id} value={id}>Магазин {id}</option>)}</select>
        <select className="field" aria-label="Сортировка закупок" value={sort} onChange={e=>{setSort(e.target.value as Sort);setPage(0);}}><option value="suggested">По объёму заказа</option><option value="loss">По потерям спроса</option><option value="risk">По риску</option><option value="demand">По спросу</option></select>
        <div className="fp-risk-filter">
          <Field label={'Риск от '+percent(onlyAlerts?alertRisk:risk,1)}>
            <input type="range" min="0" max="1" step="0.001" className="plain-range" value={onlyAlerts?alertRisk:risk}
              onChange={e=>{setRisk(Number(e.target.value));setOnlyAlerts(false);setPage(0);}}/>
          </Field>
          <label className="fp-check"><input type="checkbox" checked={onlyAlerts} onChange={e=>{setOnlyAlerts(e.target.checked);setRisk(e.target.checked?alertRisk:0);setPage(0);}}/>Только предупреждения от {percent(result.threshold,1)}</label>
        </div>
      </div>
      <div className="fp-table-summary num"><span>{number(filtered.length)} позиций в выборке</span><span>Доп. заказ: <b>{number(scenario.ordered,2)} норм. ед.</b></span><span>Потери: <b>{number(totals.loss,2)}</b></span></div>
      <div className="fp-table-scroll" tabIndex={0} aria-label="Прокрутка таблицы закупок">
        <table className="fp-order-table num" aria-label="План закупок">
          <thead><tr><th>Магазин / город</th><th>Товар</th><th>Риск / начало*</th><th>Спрос</th><th>Потери</th><th>Учтено<br/>пополнение</th><th>К заказу</th></tr></thead>
          <tbody>{filtered.slice(safePage*PAGE,(safePage+1)*PAGE).map(r=><tr key={r.key}>
            <td><b>Магазин {r.store}</b><small>{cityName(r.city,report.labels.cities)}</small></td>
            <td><b>Товар {r.product}</b></td>
            <td><span className={'fp-risk '+(r.risk>=result.threshold?'fp-risk-high':'')}>{percent(r.risk,1)}</span><small>{r.risk>=result.threshold?r.onset:'—'}</small></td>
            <td>{number(r.demand,2)}</td><td className="text-beet">{number(r.loss,2)}</td>
            <td><Quantity label={'Учтено пополнение: магазин '+r.store+', товар '+r.product} value={confirmed[r.key]} onCommit={n=>setConfirmed(old=>({...old,[r.key]:n}))}/></td>
            <td className="fp-order-cell"><b>{number(r.ordered,2)}</b><small>{r.after>1e-8?'Осталось: '+number(r.after,2):r.ordered>0?'Доп. заказ':'Закрыто'}</small></td>
          </tr>)}</tbody>
        </table>
      </div>
      {!filtered.length&&<p className="text-muted text-sm py-4">Нет позиций под выбранными фильтрами.</p>}
      <div className="fp-table-foot"><p>Все объёмы в норм. ед. * Ориентировочный час начала дефицита, не гарантированный срок.</p><div><Button disabled={safePage===0} onClick={()=>setPage(safePage-1)}>Назад</Button><span className="num">{safePage+1} / {maxPage+1}</span><Button disabled={safePage>=maxPage} onClick={()=>setPage(safePage+1)}>Далее</Button></div></div>
    </Panel>
    </div>
  </>;
}
