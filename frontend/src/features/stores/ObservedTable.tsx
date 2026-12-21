import { useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpRight, Download, Search, X, Info } from 'lucide-react';
import type { AnalyticsStore, Report } from '../../api/types';
import { categoryName, cityName, formatFull, formatShort, number, percent } from '../../lib/format';
import { Panel, Button } from '../../components/ui';
import type { StoreSelection } from './StoreDrawer';
import { downloadCsv } from '../monitoring/ReportTools';

type Sort='store_id'|'observed_hours'|'observed_stockouts'|'loss';
const loss=(r:AnalyticsStore)=> r.demand>0?r.lost_demand/r.demand:null;
const status=(r:AnalyticsStore)=>{
  const fraction=r.observed_pairs?r.observed_stockouts/r.observed_pairs:0;
  return fraction>=.5?['Критично','critical']:fraction>=.25?['Высокий','high']:['Дефицит','normal'];
};
function nextDay(date:string) {
  const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);
}

export function ObservedTable({ rows, report, category, onOpen }: {
  rows: AnalyticsStore[];
  report: Report;
  category:number|null;
  onOpen: (store: StoreSelection) => void;
}) {
  const [search,setSearch]=useState('');
  const [sort,setSort]=useState<Sort>('observed_hours');
  const [ascending,setAscending]=useState(false);
  const scoped=rows.filter(r=>r.category_id===category);
  const q=search.trim().toLocaleLowerCase('ru');
  const candidates=scoped.filter(r=>r.observed_hours>0 && (!q || ('Магазин '+r.store_id+' '+cityName(r.city_id,report.labels.cities)).toLocaleLowerCase('ru').includes(q)));
  const top=[...candidates].sort((a,b)=>b.observed_hours-a.observed_hours || a.store_id-b.store_id).slice(0,10);
  const ranked=top.map((r,i)=>({...r,rank:i+1}));
  const value=(r:AnalyticsStore)=>sort==='loss'?loss(r):r[sort];
  const shown=ranked.sort((a,b)=>{
    const x=value(a),y=value(b);
    return x===null?y===null?a.rank-b.rank:1:y===null?-1:(ascending?x-y:y-x)||a.rank-b.rank;
  });
  const max=Math.max(1,...top.map(r=>r.observed_hours));
  const topHours=top.reduce((s,r)=>s+r.observed_hours,0);
  const allHours=candidates.reduce((s,r)=>s+r.observed_hours,0);
  const scope=category===null?'Вся сеть':categoryName(category,report.labels.categories);
  const change=(key:Sort)=>{if(sort===key)setAscending(!ascending);else{setSort(key);setAscending(key==='store_id');}};
  const header=(key:Sort,label:string)=><th scope="col" aria-sort={sort===key?(ascending?'ascending':'descending'):'none'}><button type="button" onClick={()=>change(key)}>{label}{sort===key?(ascending?<ArrowUp size={13}/>:<ArrowDown size={13}/>):<ArrowUpDown size={12}/>}</button></th>;
  function csv(){
    downloadCsv('top-stores-'+report.target_date,[
      ['Место по часам','Магазин','Город','Дата','Часы без товара','Позиций с дефицитом','Позиций с фактом','Ожидаемые потери спроса, %','Следующий расчётный цикл','Статус'],
      ...shown.map(r=>[r.rank,r.store_id,cityName(r.city_id,report.labels.cities),report.target_date,r.observed_hours,r.observed_stockouts,r.observed_pairs,loss(r)===null?null:loss(r)!*100,nextDay(report.target_date)+' 06:00',status(r)[0]])
    ]);
  }
  return <Panel className="store-top-card" title="Топ-10 · где дольше всего не было товара"
    note={scope+' · '+number(scoped.length)+' магазинов · '+formatFull(report.target_date)}
    action={<div className="store-top-tools"><span className="pill num">{number(shown.length)} строк</span>
      <label className="store-search"><Search size={16}/><input aria-label="Поиск по таблице" placeholder="ID магазина или город" value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<button type="button" aria-label="Очистить поиск" onClick={()=>setSearch('')}><X size={14}/></button>}</label>
      <Button variant="primary" onClick={csv} disabled={!shown.length}><Download size={15}/>CSV</Button>
    </div>}>
    {shown.length?<div className="store-top-scroll"><table className="store-top-table num" aria-label="Топ-10 магазинов по длительности дефицита">
      <thead><tr><th scope="col">№</th>{header('store_id','Магазин')}{header('observed_hours','Часы без товара')}{header('observed_stockouts','Позиций с дефицитом')}{header('loss','Потери спроса · прогноз')}<th scope="col" title="Расчётное начало следующего цикла, не подтверждённая поставка">След. цикл</th><th scope="col">Статус</th></tr></thead>
      <tbody>{shown.map(r=><tr key={r.store_id} onClick={()=>onOpen(r)}>
        <td><span className={'store-top-rank '+(r.rank<=3?'leading':'')}>{r.rank}</span></td>
        <td><button type="button" className="store-top-name" onClick={e=>{e.stopPropagation();onOpen(r);}}>Магазин {r.store_id}<ArrowUpRight size={14}/></button><small>{cityName(r.city_id,report.labels.cities)}</small></td>
        <td><div className="store-top-hours observed-hours"><strong>{number(r.observed_hours)}</strong><span><i style={{width:r.observed_hours/max*100+'%'}}/></span></div></td>
        <td><b className="text-beet">{number(r.observed_stockouts)}</b> <small>из {number(r.observed_pairs)}</small></td>
        <td><span className="store-loss">{percent(loss(r),1)}</span></td>
        <td>{formatShort(nextDay(report.target_date))} · 06:00</td>
        <td><span className={'store-status '+status(r)[1]} title="Доля фактических дефицитов: критично от 50%, высокий от 25%">{status(r)[0]}</span></td>
      </tr>)}</tbody>
    </table></div>:<p className="text-muted text-sm py-5">{search?'По запросу ничего не найдено.':'Нет магазинов с наблюдаемым дефицитом в этом срезе.'}</p>}
    <div className="store-top-foot"><Info size={15}/><span>Топ-{shown.length} · <b>{number(topHours)} ч</b>{allHours?' — '+percent(topHours/allHours,1)+' часов дефицита выборки':''}. След. цикл — расчётное время, не подтверждённая поставка.</span></div>
  </Panel>;
}
