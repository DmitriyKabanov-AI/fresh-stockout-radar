import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useId, type PointerEvent } from 'react';
import type { Report } from '../../api/types';
import { formatFull, number, percent, plural, slotTime } from '../../lib/format';
import { Button, PageTitle, Panel } from '../ui';

export function ForecastTitle({ report, slot }: { report: Report; slot: number }) {
  const count = report.day_curve[slot].pairs;
  return (
    <PageTitle level={2}
      title={
        <>
          К {slotTime(slot)}
          {slot >= 18 && ' следующего дня'}{' '}
          {plural(count, 'может закончиться', 'могут закончиться', 'могут закончиться')}{' '}
          <span className="text-leaf num">{number(count)}</span>{' '}
          {plural(count, 'позиция', 'позиции', 'позиций')}
        </>
      }
      action={
        <span className="date-label">
          <CalendarDays size={16} aria-hidden />
          {formatFull(report.target_date)}
        </span>
      }
    >
      Прогноз от поставки в 06:00 · {number(report.summary.stores)}{' '}
      {plural(report.summary.stores, 'магазин', 'магазина', 'магазинов')} · {number(report.summary.products)}{' '}
      {plural(report.summary.products, 'товар', 'товара', 'товаров')}
    </PageTitle>
  );
}

/** Накопленное математическое ожидание из day_curve, до выбранного часа включительно. */
export function ShelfDay({
  report,
  slot,
  onChange,
}: {
  report: Report;
  slot: number;
  onChange: (slot: number) => void;
}) {
  const id = useId().replaceAll(':', '');
  const curve = report.day_curve;
  const last = curve.length - 1;
  const peak = Math.max(1, ...curve.map((p) => p.pairs));
  const step = Math.pow(10, Math.floor(Math.log10(peak / 4)));
  const top = Math.ceil(peak / (4 * step)) * 4 * step;
  const x = (i: number) => (i * 100) / last;
  const y = (i: number) => 100 - (curve[i].pairs / top) * 100;
  const line = curve.map((_, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(i)).join(' ');
  function pick(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    onChange(Math.max(0, Math.min(last, Math.round(((e.clientX - rect.left) / rect.width) * last))));
  }
  return (
    <Panel
      className="shelf"
      title="Дефицит по часам"
      note="Сколько позиций может закончиться с момента поставки"
      action={
        <div className="time-nav num">
          <Button icon disabled={!slot} aria-label="На час раньше" onClick={() => onChange(slot - 1)}>
            <ChevronLeft size={16} />
          </Button>
          <b>
            {slotTime(slot)}
            {slot >= 18 && <sup> +1</sup>}
          </b>
          <Button icon disabled={slot === last} aria-label="На час позже" onClick={() => onChange(slot + 1)}>
            <ChevronRight size={16} />
          </Button>
        </div>
      }
    >
      <div
        className="plot num"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pick(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e);
        }}
      >
        {[0, 1, 2, 3, 4].map((t) => (
          <div key={t} className="gridline" style={{ top: t * 25 + '%' }}>
            <span>{number((top * (4 - t)) / 4, top < 4 ? 1 : 0)}</span>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="var(--s1)" stopOpacity=".35" />
              <stop offset="1" stopColor="var(--s1)" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <path d={line + ' L100 100 H0 Z'} fill={'url(#' + id + ')'} />
          <path
            d={line}
            fill="none"
            stroke="var(--s1)"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        </svg>
        <div className="plot-marker" style={{ left: x(slot) + '%' }}>
          <i style={{ top: y(slot) + '%' }} />
          <b style={{ top: y(slot) + '%' }} className={slot > last / 2 ? 'on-left' : ''}>
            {number(curve[slot].pairs)}
          </b>
        </div>
        {curve.map(
          (p, i) =>
            ((i % 3 === 0 && last - i > 2) || i === last) && (
              <span
                key={i}
                className={'tick ' + (i % 6 && i !== last ? 'hidden sm:inline' : '')}
                style={{ left: x(i) + '%' }}
              >
                {p.label}
              </span>
            ),
        )}
      </div>
      <input
        type="range"
        min={0}
        max={last}
        value={slot}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label="Время"
        aria-valuetext={slotTime(slot) + ', ожидается дефицит по ' + number(curve[slot].pairs) + ' позициям'}
        className="shelf-range"
        style={{ backgroundSize: x(slot) + '% 5px, 100% 5px' }}
      />
    </Panel>
  );
}

export function SupplyRing({ report, slot }: { report: Report; slot: number }) {
  const total = report.summary.pairs;
  const empty = Math.round(report.day_curve[slot].pairs);
  const fraction = total ? report.day_curve[slot].pairs / total : 0;
  return (
    <Panel
      className="supply"
      title="Наличие на полках"
      note={'Ожидаемое распределение к ' + slotTime(slot) + (slot >= 18 ? ' (+1 день)' : '')}
    >
      <div className="supply-body num">
        <div
          className="stock-ring"
          style={{ background: 'conic-gradient(var(--s1) ' + (1 - fraction) * 100 + '%, var(--tag) 0)' }}
        >
          <div>
            <b>{percent(1 - fraction, 1)}</b>
            <span>в наличии</span>
          </div>
        </div>
        <dl>
          <div>
            <dt>В наличии</dt>
            <dd>{number(total - empty)}</dd>
          </div>
          <div>
            <dt>Дефицит</dt>
            <dd>{number(empty)}</dd>
          </div>
        </dl>
      </div>
    </Panel>
  );
}
