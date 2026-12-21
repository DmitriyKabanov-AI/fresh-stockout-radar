import { useForecastSelection } from '../../app/ForecastContext';
import { formatFull } from '../../lib/format';

/** Общая дата сценария; аналитика автоматически запрашивает выбранный срез. */
export function AnalyticsHorizon({ displayedDate }: { displayedDate?: string }) {
  const { draft, maxDays, targetDate, patch } = useForecastSelection();
  const select = (days: number) => patch({ days });
  const pending = displayedDate !== undefined && displayedDate !== targetDate;
  return <div className="aw-horizon">
    <div className="aw-horizon-choices">
      <span className="aw-horizon-caption">Горизонт прогноза</span>
      <div className="switches horizon" role="group" aria-label="Горизонт аналитики">
        {[[1,'День'],[7,'Неделя'],[maxDays,'Месяц']].map(([day,label]) =>
          <button key={label} type="button" disabled={Number(day)>maxDays} aria-pressed={draft.days===day} onClick={()=>select(Number(day))}>{label}</button>)}
      </div>
    </div>
    <div className="aw-horizon-range">
      <label className="aw-horizon-caption" htmlFor="analytics-horizon-range">Дней от даты данных <b className="num">{draft.days}</b></label>
      <input id="analytics-horizon-range" type="range" className="plain-range" aria-label="Дней до прогноза" aria-valuetext={draft.days+' · '+formatFull(targetDate)}
        min="1" max={maxDays} step="1" value={draft.days} onChange={e=>select(Number(e.target.value))}/>
      <div className="aw-horizon-ends num"><span>1 день</span><span>{maxDays} дней</span></div>
    </div>
    <div className="aw-horizon-date" aria-live="polite">
      <span className="aw-horizon-caption">Выбранная дата</span>
      <strong>{formatFull(targetDate)}</strong>
      {pending && <small role="status">Загрузка · пока данные за {formatFull(displayedDate)}</small>}
    </div>
  </div>;
}
