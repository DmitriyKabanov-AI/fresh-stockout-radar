import { motion, useReducedMotion } from 'framer-motion';
import { useRef, type PointerEvent } from 'react';
import type { Report } from '../../api/types';
import { number, percent, plural, slotTime } from '../../lib/format';

const ROWS = 10;

/**
 * Полка за один цикл поставки. Столбец — час, ящик — десятая часть позиций.
 * Высота столбца равна доле позиций, которые ещё есть в наличии.
 */
export function ShelfDay({ report, slot, onChange }: { report: Report; slot: number; onChange: (slot: number) => void }) {
  const curve = report.day_curve;
  const total = report.summary.pairs;
  const track = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const gone = curve[slot].pairs;

  const pick = (event: PointerEvent) => {
    const box = track.current!.getBoundingClientRect();
    const index = Math.floor(((event.clientX - box.left) / box.width) * curve.length);
    onChange(Math.min(curve.length - 1, Math.max(0, index)));
  };

  return (
    <section aria-labelledby="shelf-title" className="rounded-lg bg-surface px-4 pb-5 pt-6 sm:px-8 sm:pt-8">
      <h1 id="shelf-title" className="max-w-[22ch] text-[40px] leading-[0.95] sm:max-w-none sm:text-6xl">
        К {slotTime(slot)} {plural(gone, 'закончится', 'закончатся', 'закончатся')}{' '}
        <span className="num inline-block rounded-md bg-tag px-2.5 pb-1 text-tag-ink">{number(gone)}</span>{' '}
        из {number(total)} {plural(total, 'позиции', 'позиций', 'позиций')}
      </h1>
      <p className="mt-3 max-w-[70ch] text-muted">
        Прогноз от поставки в 06:00. Двигайте отметку времени: полка и список ниже покажут этот час.
      </p>

      <div className="mt-7 flex gap-3">
        <div aria-hidden className="num flex h-52 flex-col justify-between text-right text-xs text-muted sm:h-64">
          <span>100%</span><span>50%</span><span>0%</span>
        </div>
        <div className="min-w-0 flex-1">
          <div ref={track} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pick(e); }}
            onPointerMove={(e) => e.buttons && pick(e)}
            className="relative flex h-52 cursor-ew-resize touch-pan-y gap-[3px] border-b-[6px] border-ink/80 sm:h-64 sm:gap-1.5">
            {curve.map((point, i) => {
              const left = 1 - point.pairs / total;
              return (
                <div key={point.slot} title={`${point.label}: в наличии ${percent(left, 1)}`}
                  className={`flex h-full flex-1 flex-col-reverse gap-[2px] rounded-t-sm transition-colors duration-200 ${i === slot ? 'bg-tag/35' : ''}`}>
                  {Array.from({ length: ROWS }, (_, row) => {
                    const fill = Math.min(1, Math.max(0, left * ROWS - row));
                    return (
                      <div key={row} className="relative flex-1 overflow-hidden rounded-[2px] bg-ink/[0.06]">
                        <motion.div className="absolute inset-0 origin-bottom"
                          style={{ background: i <= slot ? 'var(--s1)' : 'color-mix(in oklab, var(--s1) 42%, var(--surface))', transition: 'background-color 200ms' }}
                          initial={still ? false : { scaleY: 0 }} animate={{ scaleY: fill }}
                          transition={{ duration: 0.35, delay: still ? 0 : i * 0.012 + row * 0.025, ease: 'easeOut' }} />
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <input type="range" min={0} max={curve.length - 1} value={slot} onChange={(e) => onChange(Number(e.target.value))}
            aria-label="Время" aria-valuetext={`${slotTime(slot)}, закончатся ${number(gone)} позиций`}
            className="shelf-range mt-3 block w-full" />
          <div aria-hidden className="num relative mt-1 h-5 text-xs text-muted">
            {curve.filter((p) => p.slot % 3 === 0).map((p) => (
              <span key={p.slot} className={p.slot % 6 ? 'absolute hidden -translate-x-1/2 sm:block' : 'absolute -translate-x-1/2'}
                style={{ left: `${((p.slot + 0.5) / curve.length) * 100}%` }}>{p.label}</span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
