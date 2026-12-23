import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import type { Report } from '../../api/types';
import { CYCLE_SLOTS, type Supply, type NightCoverage, type ImpactDay } from '../../features/analytics/supplyScenario';
import { formatDay, formatFull, number, percent, slotTime } from '../../lib/format';
import { Button, Message, Skeleton } from '../ui';

type MonthDay = { horizon: number; targetDate: string; baseline: number[]; scenario: number[]; purchase?: number[]; supplies?: number[]; impact?: ImpactDay };
type Series = 'baseline' | 'scenario' | 'purchase' | 'supplies';
const seriesKeys: Series[] = ['baseline','purchase','supplies','scenario'];
type Layers = Record<Series | 'ribbon' | 'events', boolean>;
const last = CYCLE_SLOTS - 1;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
const modelNotes: Record<NightCoverage, string> = {
  full: 'Ночь по истории', partial: 'Неполная история за ночь',
  missing: 'Нет ночного профиля', model: 'ML на 24 часа',
};

function verticalScale(days: MonthDay[]) {
  const peak = Math.max(4, ...days.flatMap(day => [...day.baseline, ...day.scenario, ...(day.purchase??[]), ...(day.supplies??[])]));
  const unit = 10 ** Math.floor(Math.log10(peak / 5));
  const step = Math.max(1, Math.round(([1, 2, 2.5, 5, 10].find(n => n * unit >= peak / 6) ?? 10) * unit));
  const top = Math.ceil(peak * 1.035 / step) * step;
  return {
    y: (v: number) => 100 - 100 * v / top,
    ticks: Array.from({length: 1 + Math.round(top / step)}, (_, i) => i * step),
  };
}

function AvailabilityPlot({ days, whole, day, slot, supplies, layers, select, playing, scenarioLabel, baselineLabel }: {
  days: MonthDay[]; whole: boolean; day: number; slot: number; supplies: Supply[];
  layers: Layers; select: (value: number) => void; playing: boolean; scenarioLabel: string; baselineLabel: string;
}) {
  const uid = useId().replaceAll(':', '');
  const [hover, setHover] = useState<number | null>(null);
  const count = days.length * CYCLE_SLOTS;
  const index = days.findIndex(d => d.horizon === day);
  const selected = index * CYCLE_SLOTS + slot;
  const probe = hover !== null && hover < count && !playing ? hover : selected;
  const active = days[Math.floor(probe / CYCLE_SLOTS)];
  const hour = probe % CYCLE_SLOTS;
  const x = (n: number) => 100 * n / (count - 1);
  const { y, ticks } = verticalScale(days);
  const chartX = x(probe);
  const base = active?.baseline[hour], adjusted = active?.scenario[hour];

  // Суточные базовые прогнозы и последовательный сценарий с переносом.
  const coords = (day: MonthDay, i: number, series: Series) =>
    (day[series]??[]).map((v,h) => x(i * CYCLE_SLOTS + h).toFixed(4) + ' ' + y(v).toFixed(4));
  const lines = days.map((d,i) => ({baseline: coords(d,i,'baseline'), scenario: coords(d,i,'scenario'), purchase: coords(d,i,'purchase'), supplies: coords(d,i,'supplies')}));
  const path = (key: Series) => lines.filter(d=>d[key].length).map(d => 'M' + d[key].join(' L')).join(' ');
  const joins = (key: Series) => lines.slice(1).map((d,i) => days[i+1].horizon === days[i].horizon + 1 && lines[i][key].length && d[key].length
    ? 'M' + lines[i][key][last] + ' L' + d[key][0] : '').join(' ');
  const ribbon = layers.ribbon && layers.baseline && layers.scenario
    ? lines.map(d => 'M' + d.scenario.join(' L') + ' L' + [...d.baseline].reverse().join(' L') + ' Z').join(' ') : '';
  const area = !layers.baseline && layers.scenario
    ? lines.map((d,i) => 'M' + d.scenario.join(' L') + ' L' + x(i*CYCLE_SLOTS+last) + ' 100 L' + x(i*CYCLE_SLOTS) + ' 100 Z').join(' ') : '';
  const axis = whole
    ? days.flatMap((d,i) => {
        if (days.length > 14 && i && i !== days.length-1 && d.horizon % 5) return [];
        const compact = days.length <= 7 || !i || i === days.length-1 ||
          (days.length > 14 ? d.horizon % 10 === 0 : i % 3 === 0 && i < days.length - 2);
        return [{label: String(d.horizon), title: formatFull(d.targetDate), left: x(i * CYCLE_SLOTS + last / 2), compact, tiny: compact}];
      })
    : [0,3,6,9,12,15,18,21,last].map(h => ({
        label: slotTime(h), title: slotTime(h), left: x(h), compact: h%6 === 0 || h === last, tiny: [0,12,last].includes(h),
      }));
  const next = supplies.find(s => s.slot > slot);
  const mainSupply = supplies.reduce<Supply | undefined>((best, s) => !best || s.qty > best.qty ? s : best, undefined);
  const amount = supplies.find(s => s.slot === hour)?.qty ?? 0;
  const change = active && hour > 0 ? Math.round(adjusted) - Math.round(active.scenario[hour-1]) : null;
  const points = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return clamp(Math.round((e.clientX-rect.left) / Math.max(1,rect.width) * (count-1)), 0, count-1);
  };
  function choose(n: number) {
    const d = days[Math.floor(n / CYCLE_SLOTS)];
    if (d) select((whole ? (d.horizon-1)*CYCLE_SLOTS : 0) + n%CYCLE_SLOTS);
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setHover(null);
  }
  // Размещаем подсказку со свободной стороны курсора, над или под рядом.
  const tipRight = chartX > 50;
  const tipSample = Math.round(count * .4);
  const side = (series: Series) => days.flatMap(d => d[series]??[]).slice(
    tipRight ? Math.max(0,probe-tipSample) : probe, tipRight ? probe+1 : probe+tipSample+1
  ).map(y);
  const upper = layers.scenario ? side('scenario') : [];
  const lower = layers.baseline ? side('baseline') : [];
  const space = Math.min(...lower) - Math.max(...upper);
  const between = !whole && !active?.purchase && upper.length && lower.length && space > 52;
  const centerY = between ? Math.max(...upper) + space / 2 : undefined;
  const visible = [...upper, ...lower, ...(layers.purchase?side('purchase'):[]), ...(layers.supplies?side('supplies'):[])];
  const tipBelow = !between && visible.filter(y => y < 48).length > visible.length / 2;
  return <div className={'aw-supply-plot ' + (whole ? 'aw-month-plot' : 'aw-day-plot')}
    data-days={days.length} data-points={count} data-dense={days.length>14}
    role="img" aria-label={whole ? 'Почасовой прогноз наличия на '+days.length+' дней' : 'Почасовой прогноз наличия за выбранный день'}
    onPointerDown={e => {
      if (!e.isPrimary || e.button !== 0) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      const n = points(e);
      setHover(n);
      choose(n);
    }}
    onPointerMove={e => {
      if (!e.isPrimary) return;
      const n = points(e);
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) choose(n);
      if (e.pointerType === 'mouse' || e.buttons) setHover(n);
    }}
    onPointerUp={finish} onPointerCancel={finish} onPointerLeave={() => setHover(null)}>
    {ticks.map(v => <div key={v} className="sh-grid" data-zero={v===0} style={{top:y(v)+'%'}}><span>{number(v)}</span></div>)}
    {whole && index >= 0 && <div className="aw-month-selected" data-horizon={day}
      style={{left:x(index*CYCLE_SLOTS)+'%',width:x(last)+'%'}}/>}
    {days.length <= 14 && axis.map(t => <i key={t.label} className="sh-guide" data-compact={t.compact} style={{left:t.left+'%'}}/>)}
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="sh-paths">
      <defs>
        <linearGradient id={uid} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="var(--hour-ok)" stopOpacity=".24"/>
          <stop offset="1" stopColor="var(--hour-ok)" stopOpacity=".035"/>
        </linearGradient>
      </defs>
      {ribbon && <path className="sh-ribbon" d={ribbon} fill={'url(#'+uid+')'}/>}
      {area && <path d={area} fill={'url(#'+uid+')'} opacity=".55"/>}
      {seriesKeys.map(key => layers[key] && days.some(d=>d[key]?.length) &&
        <g key={key} className={'sh-line sh-'+key} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path data-series={key} d={path(key)} vectorEffect="non-scaling-stroke"/>
          {whole && <path d={joins(key)} opacity=".75" vectorEffect="non-scaling-stroke"/>}
        </g>)}
    </svg>
    {layers.events && layers.scenario && days.map((d,i) => supplies.map(s => {
      const isNext = i === index && s.slot === next?.slot;
      const n = i*CYCLE_SLOTS+s.slot;
      return <div className="sh-event" key={n} data-next={isNext} data-current={i===index} data-main={s===mainSupply}
        style={{left:x(n)+'%',top:y(d.scenario[s.slot])+'%'}}><i/></div>;
    }))}
    {active && <>
      <div className="sh-crosshair" style={{left:chartX+'%'}}/>
      {layers.baseline && (!layers.scenario || Math.round(base)!==Math.round(adjusted)) &&
        <div className="sh-point sh-base" style={{width:chartX+'%',top:y(base)+'%'}}><i/></div>}
      {layers.scenario && <div className="sh-point sh-adjusted" style={{width:chartX+'%',top:y(adjusted)+'%'}}><i/></div>}
      <div className="sh-tooltip" data-preview={hover!==null && !playing} data-below={tipBelow}
        style={{[tipRight ? 'right':'left']:'min(calc(100% - var(--tip-width)), calc('+(tipRight?100-chartX:chartX)+'% + 13px))',
          ...(centerY === undefined ? {} : {top:centerY+'%', transform:'translateY(-50%)'})}}>
        <div className="sh-tip-head"><span>День {active.horizon} · {formatDay(active.targetDate)}</span><b>{slotTime(hour)}</b></div>
        {layers.scenario && <div className="sh-tip-value sh-adjusted"><i/>{scenarioLabel}<b>{number(adjusted)}</b></div>}
        {layers.baseline && <div className="sh-tip-value sh-base"><i/>{baselineLabel}<b>{number(base)}</b></div>}
        {layers.purchase && active.purchase && <div className="sh-tip-value sh-purchase"><i/>Только закупка<b>{number(active.purchase[hour])}</b></div>}
        {layers.supplies && active.supplies && <div className="sh-tip-value sh-timed"><i/>Только пополнения<b>{number(active.supplies[hour])}</b></div>}
        {layers.baseline && layers.scenario && <div className="sh-tip-value sh-blue"><i/>Прирост наличия<b>+{number(Math.max(0,adjusted-base))}</b></div>}
        <div className="sh-tip-foot">
          <span>{change===null ? 'Начало дня' : 'За час '+(change>0?'+':'')+number(change)}</span>
          <span>Пополнение {amount?'+'+number(amount):'0'}</span>
        </div>
      </div>
    </>}
    {axis.map(t => <span key={t.label} className="tick" title={t.title} data-compact={t.compact} data-tiny={t.tiny}
      data-edge={whole?'middle':t.left===0?'start':t.left===100?'end':'middle'} style={{left:t.left+'%'}}>{t.label}</span>)}
    <span className="sh-axis-name">{whole?'День прогноза':'Часы суток'}</span>
  </div>;
}

export function ShelfDay({ report, slot, onChange, baseline, scenario, purchase, supplyOnly, purchaseActive, purchaseClosed, supplyClosed, covered, reserve, carryIn, waitingForPeriod, supplies, scope, night,
  month, impact, horizon, requestedHorizon, requestedDate, maxDays, onPeriodChange, monthError, retryMonth }: {
  report: Report; slot: number; onChange: (slot: number) => void;
  baseline: number[]; scenario: number[]; purchase?:number[]; supplyOnly?:number[]; purchaseActive:boolean; purchaseClosed:number; supplyClosed:number; covered: number; reserve: number; carryIn: number; waitingForPeriod: boolean; supplies: Supply[]; scope: string; night:NightCoverage;
  month?:MonthDay[]; impact?:ImpactDay; horizon:number; requestedHorizon:number; requestedDate:string; maxDays:number;
  onPeriodChange:(day:number,hour:number)=>void; monthError?:string; retryMonth:()=>void;
}) {
  const title = useId();
  const [whole, setWhole] = useState(true);
  const [zoom, setZoom] = useState(maxDays);
  const [start, setStart] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [layers, setLayers] = useState<Layers>({baseline:true, scenario:true, purchase:true, supplies:true, ribbon:true, events:true});
  const pending = requestedHorizon !== horizon;
  const day = whole ? requestedHorizon : horizon;
  const date = whole ? requestedDate : report.target_date;
  const sliderMax = whole ? maxDays*CYCLE_SLOTS-1 : last;
  const sliderValue = whole ? (day-1)*CYCLE_SLOTS+slot : slot;
  const selected = whole ? month?.find(d => d.horizon === day) : {baseline,scenario,impact,purchase,supplies:supplyOnly};
  const first = clamp(start, Math.max(0,day-zoom), Math.min(day-1,Math.max(0,maxDays-zoom)));
  const days = whole ? (month??[]).filter(d => d.horizon>first && d.horizon<=first+zoom)
    : [{horizon, targetDate:report.target_date, baseline, scenario, purchase, supplies:supplyOnly}];
  // При перетаскивании оставляем видимое окно неподвижным, пока курсор внутри него.
  useEffect(() => { if (whole && first !== start) setStart(first); }, [first,start,whole]);

  function selectTime(value:number) {
    const v=clamp(Math.round(value),0,sliderMax);
    if(whole) onPeriodChange(Math.floor(v/CYCLE_SLOTS)+1,v%CYCLE_SLOTS);
    else onChange(v);
  }
  function manual(value:number) {
    setPlaying(false);
    selectTime(value);
  }
  const advance = useRef(selectTime);
  useEffect(() => { advance.current = selectTime; });
  useEffect(() => {
    if (!playing) return;
    if (sliderValue>=sliderMax || (whole && monthError)) { setPlaying(false); return; }
    if (pending || !selected) return;
    const timer = window.setTimeout(() => advance.current(sliderValue + 1), whole ? 130 : 390);
    return () => window.clearTimeout(timer);
  }, [playing,sliderValue,sliderMax,whole,pending,!!selected,monthError]);
  useEffect(() => {
    const pause = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener('visibilitychange',pause);
    return () => document.removeEventListener('visibilitychange',pause);
  }, []);
  const enabled = supplies.filter(s=>s.enabled && s.qty>0).sort((a,b)=>a.slot-b.slot);
  const baselineLabel = purchaseActive ? 'Без закупки и поставок' : 'Без поставок';
  const scenarioLabel = purchaseActive ? (enabled.length ? 'Закупка + поставки' : 'С доп. закупкой') : 'С поставками';
  const next = enabled.find(s=>s.slot>slot);
  const capacity = enabled.filter(s=>s.slot<=slot).reduce((sum,s)=>sum+s.qty,0);
  const tomorrow = !next && horizon<maxDays ? enabled[0] : undefined;
  const upcoming = next ?? tomorrow;
  const both = layers.baseline && layers.scenario;
  function toggle(key:keyof Layers) {
    setLayers(prev => {
      const updated = {...prev,[key]:!prev[key]};
      if (!updated.baseline && !updated.scenario) updated[key==='baseline'?'scenario':'baseline']=true;
      return updated;
    });
  }
  const tag = (v:number) => scope==='Вся сеть' && report.summary.pairs>0
    ? <span title="Доля всех позиций сети">{percent(v/report.summary.pairs,1)}</span> : null;
  const note = slot>=report.day_curve.length
    ? (night==='missing'?', ночной профиль недоступен':', ночная историческая оценка') : ', прогноз';
  const ranges = [...new Set([7,14,maxDays].filter(n => n<=maxDays))];
  return <section className="aw-hourly-supply aw-monthly-availability num" aria-labelledby={title}>
    <div className="sh-heading">
      <h2 id={title}>Наличие по часам</h2>
      <div className="sh-switch" role="group" aria-label="Масштаб графика">
        <button type="button" aria-pressed={whole} onClick={()=>{setPlaying(false);setWhole(true);}}>Весь период</button>
        <button type="button" aria-pressed={!whole} onClick={()=>{setPlaying(false);setWhole(false);}}>Выбранный день</button>
      </div>
    </div>
    <p className="sh-sub">{scope} · Без группы риска · 00:00–23:00 · {modelNotes[night]}</p>
    <div className="sh-date">
      <span>День {day}<i aria-hidden="true"> · </i><time dateTime={date}>{formatFull(date)}</time></span>
      <div className="sh-time">
        <button type="button" disabled={sliderValue===0} aria-label="На час раньше" onClick={()=>manual(sliderValue-1)}><ChevronLeft size={16}/></button>
        <b>{slotTime(slot)}</b>
        <button type="button" disabled={sliderValue===sliderMax} aria-label="На час позже" onClick={()=>manual(sliderValue+1)}><ChevronRight size={16}/></button>
      </div>
    </div>
    <div className="sh-legend" role="group" aria-label="Линии графика">
      <button type="button" className="sh-base" aria-pressed={layers.baseline} onClick={()=>toggle('baseline')}>
        <span><i/>{baselineLabel}</span><strong className="aw-label-base">{number(selected?.baseline[slot])}</strong>
      </button>
      <button type="button" className="sh-adjusted" aria-pressed={layers.scenario} onClick={()=>toggle('scenario')}>
        <span><i/>{scenarioLabel}</span><strong className="aw-label-scenario">{number(selected?.scenario[slot])}</strong>
      </button>
      {selected?.purchase && selected?.supplies && <>
        <button type="button" className="sh-purchase" aria-pressed={layers.purchase} onClick={()=>toggle('purchase')}>
          <span><i/>Только доп. закупка</span><strong className="aw-label-purchase">{number(selected.purchase[slot])}</strong>
        </button>
        <button type="button" className="sh-timed" aria-pressed={layers.supplies} onClick={()=>toggle('supplies')}>
          <span><i/>Только пополнения</span><strong className="aw-label-timed">{number(selected.supplies[slot])}</strong>
        </button>
      </>}
    </div>
    <div className="sh-loss" aria-label="Ожидаемые потери продаж" aria-live={playing?'off':'polite'}>
      <div className="sh-loss-heading" title="Ожидаемый спрос по категории при наличии × число отсутствующих позиций. В нормализованных единицах датасета.">
        <span>Потери продаж</span><small>{whole?'С начала периода':'С начала суток'} · норм. ед.</small>
      </div>
      {selected?.impact && (whole?selected.impact.periodBaselineLoss[slot]:selected.impact.baselineLoss[slot])!=null && !waitingForPeriod
        ? <div className="sh-legend sh-loss-values" role="group" aria-label="Сценарии потерь продаж">
          <button type="button" className="sh-base sh-loss-item" aria-pressed={layers.baseline} onClick={()=>toggle('baseline')}
            title="Показать или скрыть линию без поставок на графике">
            <span><i aria-hidden="true"/>{baselineLabel}</span><strong>{number((whole?selected.impact.periodBaselineLoss:selected.impact.baselineLoss)[slot],1)}</strong>
          </button>
          <button type="button" className="sh-adjusted sh-loss-item" aria-pressed={layers.scenario} onClick={()=>toggle('scenario')}
            title="Показать или скрыть итоговый сценарий на графике">
            <span><i aria-hidden="true"/>{scenarioLabel}</span><strong>{number((whole?selected.impact.periodScenarioLoss:selected.impact.scenarioLoss)[slot],1)}</strong>
          </button>
        </div>
        : <small className="sh-loss-missing">{!selected?.impact || waitingForPeriod ? 'Ожидание расчёта периода' : 'Модель спроса недоступна · обновите recovery'}</small>}
    </div>
    <div className="sh-toolbar">
      <span>Позиций в наличии</span>
      {whole && ranges.length>1 && <div className="sh-switch" role="group" aria-label="Масштаб дней">
        {ranges.map(n => <button type="button" key={n} aria-pressed={zoom===n} onClick={()=>{
          setZoom(n); setStart(clamp(day-1-Math.floor(n/2),0,maxDays-n));
        }}>{n} дн.</button>)}
      </div>}
      <div className="sh-flags">
        <button type="button" disabled={!both} aria-pressed={both && layers.ribbon} onClick={()=>toggle('ribbon')}
          title="Разница в наличии с пополнениями и без них">Зона дефицита</button>
        <button type="button" className="sh-blue" disabled={!layers.scenario} aria-pressed={layers.scenario && layers.events}
          onClick={()=>toggle('events')} title="Показать отметки включённых пополнений"><i/>Пополнение</button>
      </div>
    </div>
    {whole && monthError ? <div className="sh-feedback"><Message title="Месячный график недоступен" action={<Button onClick={retryMonth}>Повторить</Button>}>{monthError}</Message></div>
      : !days.length ? <div className="sh-feedback" role="status" aria-label="Загрузка графика на весь период"><Skeleton className="h-64"/></div>
      : <AvailabilityPlot key={whole?'month':'day'} days={days} whole={whole} day={day} slot={slot} supplies={enabled}
          layers={layers} select={manual} playing={playing} scenarioLabel={scenarioLabel} baselineLabel={baselineLabel}/>}
    <div className="sh-slider">
      <button type="button" className="sh-play" aria-label={playing?'Пауза':'Проиграть по часам'}
        disabled={!selected || (whole && !!monthError)} onClick={()=>{
          if (!playing && sliderValue===sliderMax) selectTime(0);
          setPlaying(!playing);
        }}>{playing?<Pause size={15}/>:<Play size={15}/>}</button>
      <div>
        <input type="range" min={0} max={sliderMax} value={sliderValue} onChange={e=>manual(Number(e.target.value))}
          onPointerDown={()=>setPlaying(false)} aria-label={whole?'Час периода':'Время'}
          aria-valuetext={(whole?'День '+day+' · '+formatFull(date)+' · ':'')+slotTime(slot)+(selected ? note+' наличия '+number(selected.scenario[slot])+' позиций без группы риска':'')}
          style={{backgroundSize:(sliderValue*100/sliderMax)+'% 5px, 100% 5px'}}/>
        <div className="aw-month-hour-ticks">{whole ?
          <><span>День 1</span><span>День {Math.ceil(maxDays/2)}</span><span>День {maxDays}</span></> :
          [0,6,12,18,last].map(h=><span key={h}>{slotTime(h)}</span>)}</div>
      </div>
    </div>
    {pending && <p className="sh-pending" role="status">Загрузка выбранного дня · показатели пока за {formatFull(report.target_date)}</p>}
    <div className="aw-hour-stats" aria-live={playing?'off':'polite'}>
      <div className="sh-base"><small>{baselineLabel}</small>
        <strong className="aw-hour-bad-val">{number(baseline[slot])}</strong>
        <div>{tag(baseline[slot])} Базовый прогноз</div></div>
      <div className="sh-adjusted"><small>{scenarioLabel}</small>
        <strong className="aw-hour-ok-val">{number(scenario[slot])}</strong>
        <div>{tag(scenario[slot])} Сценарий</div></div>
      <div className="sh-blue"><small>Закрыто дефицита</small>
        <strong className="aw-hour-supply-val">{number(covered)}</strong>
        <div>{purchaseActive ? <>Закупка {number(purchaseClosed)} · поставки {number(supplyClosed)}</> : carryIn ? 'С учётом переноса' : capacity ? 'Из '+number(capacity)+' поз.' : 'Нет пополнений'}</div></div>
      <div><small>След. пополнение</small>
        <strong className="aw-hour-next">{upcoming?slotTime(upcoming.slot):'—'}</strong>
        <div>{upcoming ? '+'+number(upcoming.qty)+' поз. · '+(tomorrow?'завтра':'через '+(upcoming.slot-slot)+' ч') : enabled.length?'До конца периода нет':'Все отключены'}</div></div>
    </div>
    {purchaseActive && enabled.length>0 && !waitingForPeriod && <p className="sh-combined-note">Итоговый сценарий учитывает доп. закупку, затем почасовые поставки по оставшемуся дефициту. {supplyClosed===0 && purchaseClosed>0 && reserve>0 && <>К выбранному часу дополнительного эффекта от поставок нет; неиспользованный объём остаётся в резерве.</>}</p>}
    <p className="aw-hour-reserve">{waitingForPeriod ? 'Перенос резерва недоступен без месячного прогноза' : <>К {slotTime(slot)}: пополнение <b>{number(capacity)}</b> · перенос <b>{number(carryIn)}</b> · свободный резерв <b>{number(reserve)}</b> поз.</>}</p>
  </section>;
}
