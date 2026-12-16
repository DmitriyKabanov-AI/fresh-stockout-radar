import { useId } from 'react';
import { cn } from '@/lib/cn';
import { fmt } from '@/lib/format';

export function FilterBar({
  children,
  onReset,
  className,
}: {
  children: React.ReactNode;
  onReset?: () => void;
  className?: string;
}) {
  return (
    <div
      role="search"
      aria-label="Filters"
      className={cn(
        'card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-end',
        className,
      )}
    >
      {children}
      {onReset && (
        <button type="button" className="btn self-end" onClick={onReset}>
          Reset
        </button>
      )}
    </div>
  );
}

interface SelectProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  allLabel?: string;
}

export function SelectFilter({ label, value, onChange, options, allLabel = 'All' }: SelectProps) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function NumberFilter({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input
        id={id}
        className="input num"
        inputMode="numeric"
        pattern="[0-9]*"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
      />
    </div>
  );
}

interface SliderProps {
  label: string;
  value: number;
  onChange: (v: number) => void;
  pStar: number;
  onResetToPStar?: () => void;
}

/** Probability threshold slider; marks P* and offers a one-click reset to it. */
export function ThresholdFilter({ label, value, onChange, pStar, onResetToPStar }: SliderProps) {
  const id = useId();
  const atStar = Math.abs(value - pStar) < 0.005;
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label htmlFor={id} className="label mb-0">
          {label}
        </label>
        <span className="num text-xs font-semibold">{fmt.pct(value)}</span>
      </div>
      <div className="relative flex h-9 items-center">
        <input
          id={id}
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-full"
          aria-valuetext={`${fmt.pct(value)}${atStar ? ', equals P*' : ''}`}
        />
      </div>
      <div className="flex items-center justify-between text-xs text-muted">
        <span>P* = {fmt.pct1(pStar)}</span>
        {onResetToPStar && !atStar && (
          <button type="button" className="font-medium text-accent hover:underline" onClick={onResetToPStar}>
            Use P*
          </button>
        )}
      </div>
    </div>
  );
}
