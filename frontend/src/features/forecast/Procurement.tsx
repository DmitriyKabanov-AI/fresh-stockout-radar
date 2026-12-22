import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, Download, PackagePlus, Search, Store, Target, TrendingDown } from 'lucide-react';
import type { OrderRow, ProcurementRow } from './procurement';
import { planOrders, summarize } from './procurement';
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
  const [onlyOrder,setOnlyOrder]=useState(true);
  const [search,setSearch]=useState('');
  const [sort,setSort]=useState<Sort>('suggested');
  const [store,setStore]=useState<number|undefined>();
  const [page,setPage]=useState(0);
  const planned=useMemo(()=>planOrders(rows,reserve,confirmed),[rows,reserve,confirmed]);
  const totals=useMemo(()=>summarize(planned),[planned]);
  const stores=useMemo(()=>{
    const map=new Map<number,OrderRow[]>();
    for(const r of planned){const group=map.get(r.store) ?? [];group.push(r);map.set(r.store,group);}
    return Array.from(map,([id,items])=>({id,city:items[0].city,...summarize(items)})).sort((a,b)=>b.suggested-a.suggested||a.id-b.id);
  },[planned]);
  const filtered=useMemo(()=>planned.filter(r=>(!onlyAlerts||r.risk>=result.threshold)&&(!onlyOrder||r.suggested>0)&& (store===undefined||store===r.store)&&(!search.trim()||[String(r.store),String(r.product), 'магазин '+r.store,'товар '+r.product].some(s=>s.includes(search.trim().toLowerCase())))).sort((a,b)=>b[sort]-a[sort]||a.store-b.store||a.product-b.product),[planned,onlyAlerts,onlyOrder,store,search,sort,result.threshold]);
  const selection=useMemo(()=>summarize(filtered),[filtered]);
  const maxPage=Math.max(0,Math.ceil(filtered.length/PAGE)-1);
  const safePage=Math.min(page,maxPage);
  const exportPlan=()=>downloadRiskExcel('purchase-plan_'+result.target_date+'_reserve-'+reserve+'pct',[
    ['Дата','Город ID','Магазин ID','Товар ID','Учтено, норм. ед.','Риск','Ориентир начала','Спрос, норм. ед.','Потери, норм. ед.','Доп. заказ, норм. ед.'],
    ...filtered.map(r=>[r.date,r.city,r.store,r.product,r.confirmed,r.risk,r.risk>=result.threshold?r.onset:null,r.demand,r.loss,r.suggested])
  ]);
  const top=stores.filter(s=>s.suggested>0).slice(0,6);
  const served=Math.max(0,totals.demand-totals.loss);
  const potential=Math.min(totals.loss,totals.covered);
  const uncovered=Math.max(0,totals.loss-potential);
  const denom=served+potential+uncovered;
  const coverage=[
    {label:'Спрос, обеспеченный базовым прогнозом',value:served,color:'var(--s1)'},
    {label:'Потенциально закрыто учтённым пополнением',value:potential,color:'var(--s3)'},
    {label:'Ожидаемый незакрытый спрос',value:uncovered,color:'var(--s4)'}
  ];
  return <>
    <section className="fp-order-summary" aria-label="Сводка закупок">
      <div className="fp-order-intro">
        <div><span className="fp-eyebrow"><PackagePlus size={16}/> План пополнения · {formatFull(result.target_date)}</span>
        <h2>{totals.count ? 'Закройте ожидаемый дефицит' : 'Дополнительное пополнение не требуется'}</h2>
        <p>Оценка на выбранные сутки, не суммарный заказ на весь период.</p></div>
        <a href="#forecast-orders" className="fp-jump">К списку закупок <ArrowDown size={16}/></a>
      </div>
      <div className="fp-order-kpis num">
        <div><span><PackagePlus size={16}/> Доп. заказ</span><strong className="text-leaf">{number(totals.suggested,2)}</strong><small>норм. ед. · {number(totals.count)} позиций</small></div>
        <div><span><TrendingDown size={16}/> Ожидаемые потери</span><strong className="text-beet">{number(totals.loss,2)}</strong><small>норм. ед. без доп. пополнения</small></div>
        <div><span><Target size={16}/> Спрос на дату</span><strong>{number(totals.demand,2)}</strong><small>норм. ед. · {number(rows.length)} пар</small></div>
        <div><span><Store size={16}/> Магазины к пополнению</span><strong>{number(stores.filter(s=>s.count>0).length)}</strong><small>из {number(stores.length)} в расчёте</small></div>
      </div>
    </section>
    <div className="fp-proc-grid">
      <Panel title="Условия заказа" note="Управляйте дополнительным объёмом, не изменяя прогноз ML.">
        <Field label={'Резерв сверх ожидаемых потерь · '+reserve+'%'}>
          <input type="range" min="0" max="50" step="5" className="plain-range" value={reserve} onChange={e=>setReserve(Number(e.target.value))}/>
        </Field>
        <div className="fp-scale"><span>Без резерва</span><span>+50%</span></div>
        <div className="fp-coverage num" aria-label="Покрытие ожидаемого спроса">
          <div className="fp-coverage-top"><b>Покрытие спроса</b><strong>{denom?percent((served+potential)/denom,1):'—'}</strong></div>
          <div className="fp-coverage-track">{coverage.map(c=><i key={c.label} style={{width:denom?100*c.value/denom+'%':'0%',background:c.color}}/>)}</div>
          {coverage.map(c=><div className="fp-coverage-legend" key={c.label}><i style={{background:c.color}}/><span>{c.label}</span><b>{number(c.value,2)}</b></div>)}
        </div>
        <div className="fp-math num">
          <div><span>Ожидаемый дефицит спроса</span><b>{number(totals.loss,2)}</b></div>
          <div><span>Уже учтено пополнений</span><b>{number(totals.confirmed,2)}</b></div>
          <div><span>Незакрытые потери до нового заказа</span><b>{number(totals.remaining,2)}</b></div>
          <div className="fp-math-total"><span>Дополнительно заказать</span><b>{number(totals.suggested,2)}</b></div>
        </div>
        <p className="fp-unit-note"><AlertTriangle size={16}/><span>Единицы нормализованы. Остатки, упаковки и реальные поставки отсутствуют в датасете. Объём — ориентир для сверки с учётной системой, не количество штук. Введённые пополнения сохраняются только до выхода со вкладки.</span></p>
        <details className="fp-formula"><summary>Как рассчитывается объём?</summary><p>Для каждой пары: максимум из нуля и ожидаемых потерь × (1 + резерв) минус подтверждённое дополнительное пополнение. Округление вверх до 0,01 норм. ед. Пополнение должно поступить до риска дефицита. Резерв не учитывает срок годности и не гарантирует предотвращение потерь.</p></details>
      </Panel>
      <Panel title="Где нужно пополнение" note="Магазины с наибольшим объёмом дополнительного заказа. Нажмите для фильтра таблицы."
        action={store!==undefined?<Button onClick={()=>{setStore(undefined);setPage(0);}}>Вся выборка</Button>:undefined}>
        <div className="fp-store-list">
          {top.map(s=><button type="button" key={s.id} aria-pressed={store===s.id} onClick={()=>{setStore(store===s.id?undefined:s.id);setPage(0);}}>
            <span className="fp-store-label"><b>Магазин {s.id}</b><small>{cityName(s.city,report.labels.cities)} · {number(s.count)} поз.</small></span>
            <span className="fp-store-numbers num"><b>{number(s.suggested,2)}</b><small>норм. ед.</small></span>
            <span className="fp-store-track"><i style={{width:100*s.suggested/top[0].suggested+'%'}}/></span>
          </button>)}
          {!top.length&&<p className="text-muted text-sm">Нет дополнительного объёма для заказа.</p>}
        </div>
      </Panel>
    </div>
    <Panel id="forecast-orders" title="План закупок по магазинам и товарам"
      note="Куда направить дополнительный объём. Укажите подтверждённые пополнения сверх базового прогноза и нажмите Enter."
      action={<Button variant="primary" disabled={!filtered.length} onClick={exportPlan}><Download size={16}/> Скачать Excel</Button>}>
      <div className="fp-table-tools">
        <label className="fp-search"><Search size={16}/><input aria-label="Поиск по магазину или товару" placeholder="Магазин или товар, ID" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label>
        <select className="field" aria-label="Магазин плана закупок" value={store??''} onChange={e=>{setStore(e.target.value===''?undefined:Number(e.target.value));setPage(0);}}><option value="">Все магазины</option>{stores.slice().sort((a,b)=>a.id-b.id).map(s=><option key={s.id} value={s.id}>Магазин {s.id}</option>)}</select>
        <select className="field" aria-label="Сортировка закупок" value={sort} onChange={e=>{setSort(e.target.value as Sort);setPage(0);}}><option value="suggested">По объёму заказа</option><option value="loss">По потерям спроса</option><option value="risk">По риску</option><option value="demand">По спросу</option></select>
        <label className="fp-check"><input type="checkbox" checked={onlyOrder} onChange={e=>{setOnlyOrder(e.target.checked);setPage(0);}}/>К заказу</label>
        <label className="fp-check"><input type="checkbox" checked={onlyAlerts} onChange={e=>{setOnlyAlerts(e.target.checked);setPage(0);}}/>Риск от {percent(result.threshold,1)}</label>
      </div>
      <div className="fp-table-summary num"><span>{number(filtered.length)} позиций в выборке</span><span>Доп. заказ: <b>{number(selection.suggested,2)} норм. ед.</b></span><span>Потери: <b>{number(selection.loss,2)}</b></span></div>
      <div className="fp-table-scroll" tabIndex={0} aria-label="Прокрутка таблицы закупок">
        <table className="fp-order-table num" aria-label="План закупок">
          <thead><tr><th>Магазин / город</th><th>Товар</th><th>Риск / начало*</th><th>Спрос</th><th>Потери</th><th>Учтено<br/>пополнение</th><th>К заказу</th></tr></thead>
          <tbody>{filtered.slice(safePage*PAGE,(safePage+1)*PAGE).map(r=><tr key={r.key}>
            <td><b>Магазин {r.store}</b><small>{cityName(r.city,report.labels.cities)}</small></td>
            <td><b>Товар {r.product}</b></td>
            <td><span className={'fp-risk '+(r.risk>=result.threshold?'fp-risk-high':'')}>{percent(r.risk,1)}</span><small>{r.risk>=result.threshold?r.onset:'—'}</small></td>
            <td>{number(r.demand,2)}</td><td className="text-beet">{number(r.loss,2)}</td>
            <td><Quantity label={'Учтено пополнение: магазин '+r.store+', товар '+r.product} value={confirmed[r.key]} onCommit={n=>setConfirmed(old=>({...old,[r.key]:n}))}/></td>
            <td className="fp-order-cell"><b>{number(r.suggested,2)}</b><small>{r.suggested>0?'Доп. заказ':'Закрыто'}</small></td>
          </tr>)}</tbody>
        </table>
      </div>
      {!filtered.length&&<p className="text-muted text-sm py-4">Нет позиций под выбранными фильтрами.</p>}
      <div className="fp-table-foot"><p>Все объёмы в норм. ед. * Ориентировочный час начала дефицита, не гарантированный срок.</p><div><Button disabled={safePage===0} onClick={()=>setPage(safePage-1)}>Назад</Button><span className="num">{safePage+1} / {maxPage+1}</span><Button disabled={safePage>=maxPage} onClick={()=>setPage(safePage+1)}>Далее</Button></div></div>
    </Panel>
  </>;
}
