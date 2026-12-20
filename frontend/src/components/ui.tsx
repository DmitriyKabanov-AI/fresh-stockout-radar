import type { LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { percent, riskLevel } from '../lib/format';

/* ── Кнопка ─────────────────────────────────────────────────────────── */
const variants = {
  primary: 'bg-leaf text-white hover:brightness-110 dark:text-[#08231b]',
  tag: 'bg-tag text-tag-ink hover:brightness-105',
  quiet: 'border border-line bg-surface text-ink hover:border-muted hover:bg-sunken',
};
export const buttonClass = (variant: keyof typeof variants = 'quiet', icon = false) =>
  clsx(
    'press action inline-flex h-10 items-center justify-center gap-2 rounded-xl text-sm font-medium',
    icon ? 'w-10 shrink-0' : 'px-4',
    'transition duration-200 active:scale-[0.97] disabled:opacity-45 disabled:active:scale-100',
    variants[variant],
  );

/** Запускает волну от точки нажатия. */
export function ripple(event: PointerEvent<HTMLElement>) {
  const el = event.currentTarget;
  const box = el.getBoundingClientRect();
  el.style.setProperty('--px', `${event.clientX - box.left}px`);
  el.style.setProperty('--py', `${event.clientY - box.top}px`);
  el.classList.remove('pressed');
  void el.offsetWidth;
  el.classList.add('pressed');
}

export function Button({
  variant,
  icon,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants; icon?: boolean }) {
  return (
    <button
      type="button"
      onPointerDown={ripple}
      className={clsx(buttonClass(variant, icon), className)}
      {...rest}
    />
  );
}

/* ── Панель ─────────────────────────────────────────────────────────── */
export function Panel({
  title,
  note,
  action,
  children,
  className,
  id,
}: {
  title?: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  const heading = useId();
  return (
    <section id={id} aria-labelledby={title ? heading : undefined} className={clsx('panel', className)}>
      {(title || action) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="max-w-[68ch]">
            <h2 id={heading} className="panel-title">
              {title}
            </h2>
            {note && <p className="mt-1 text-[13px] text-muted">{note}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageTitle({
  title,
  children,
  action,
  level = 1,
}: {
  title: ReactNode;
  level?: 1 | 2;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="page-title">
      <div>
        {level === 1 ? <h1>{title}</h1> : <h2>{title}</h2>}
        {children && <div className="page-subtitle">{children}</div>}
      </div>
      {action}
    </header>
  );
}

type Stat = [string, ReactNode, ReactNode, LucideIcon, 'mint' | 'amber' | 'sky' | 'rose' | 'purple'];

export function Stats({ items }: { items: Stat[] }) {
  return (
    <dl className="stats num">
      {items.map(([label, value, note, Icon, tone]) => (
        <div className="stat" key={label}>
          <dt>
            <span className={tone}>
              <Icon size={18} aria-hidden />
            </span>
            {label}
          </dt>
          <dd>{value}</dd>
          <dd>{note}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ── Риск ───────────────────────────────────────────────────────────── */
const RISK = {
  high: { word: 'высокий', className: 'bg-beet-soft text-beet', icon: 'M8 2.5 14.5 13.5h-13Z' },
  medium: { word: 'средний', className: 'bg-tag text-tag-ink', icon: 'M8 2 14 8 8 14 2 8Z' },
  low: { word: 'низкий', className: 'bg-leaf-soft text-leaf', icon: 'M3 8a5 5 0 1 0 10 0A5 5 0 1 0 3 8Z' },
};
/** Форма значка меняется вместе с цветом, чтобы уровень читался без цвета. */
export function RiskTag({ value, threshold }: { value: number; threshold: number }) {
  const risk = RISK[riskLevel(value, threshold)];
  return (
    <span
      title={`Риск ${risk.word}`}
      className={clsx(
        'num inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
        risk.className,
      )}
    >
      <svg viewBox="0 0 16 16" className="size-2.5" aria-hidden>
        <path d={risk.icon} fill="currentColor" />
      </svg>
      {percent(value)}
      <span className="sr-only">, риск {risk.word}</span>
    </span>
  );
}

/* ── Поля ───────────────────────────────────────────────────────────── */
export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={clsx('flex flex-col gap-1 text-[13px] text-muted', className)}>
      {label}
      {children}
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
}) {
  const id = useId();
  return (
    <div role="group" aria-label={label} className="flex flex-wrap rounded-xl bg-sunken p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={clsx(
            'relative rounded-lg px-3 py-1.5 text-sm transition-colors duration-200',
            o.value === value ? 'font-medium text-ink' : 'text-muted hover:text-ink',
          )}
        >
          {o.value === value && (
            <motion.span
              layoutId={id}
              transition={{ duration: 0.2 }}
              className="absolute inset-0 rounded-lg bg-surface shadow-sm"
            />
          )}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/* ── Раскрытие ──────────────────────────────────────────────────────── */
export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-2 rounded py-1 text-sm font-medium text-leaf hover:underline"
      >
        <motion.svg
          animate={{ rotate: open ? 90 : 0 }}
          transition={{ duration: 0.2 }}
          viewBox="0 0 16 16"
          className="size-3"
          aria-hidden
        >
          <path d="m5 2 7 6-7 6Z" fill="currentColor" />
        </motion.svg>
        {label}
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="overflow-hidden"
          >
            <div className="pt-3">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ── Боковая карточка ───────────────────────────────────────────────── */
export function Drawer({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !ref.current) return;
      const items = ref.current.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input, select',
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      before?.focus();
    };
  }, [open]);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="absolute inset-0 bg-[#0b1d1b]/55"
          />
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            tabIndex={-1}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 40 }}
            className="absolute inset-y-0 right-0 w-full max-w-xl overflow-y-auto bg-surface p-5 outline-none sm:p-7"
          >
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/* ── Состояния ──────────────────────────────────────────────────────── */
export const Skeleton = ({ className }: { className?: string }) => (
  <div aria-hidden className={clsx('skeleton', className)} />
);

export function PageSkeleton() {
  return (
    <div role="status" aria-label="Загрузка" className="space-y-6">
      <Skeleton className="h-12 w-2/3 max-w-lg" />
      <Skeleton className="h-72" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}

export function Message({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-lg bg-sunken p-6">
      <h3 className="text-2xl leading-tight">{title}</h3>
      {children && <div className="mt-2 max-w-[68ch] text-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ── Пары «показатель — значение» ───────────────────────────────────── */
export function Facts({ items, className }: { items: [string, ReactNode, string?][]; className?: string }) {
  return (
    <dl className={clsx('facts grid gap-2', className)}>
      {items.map(([label, value, note]) => (
        <div key={label} className="min-w-0 rounded-xl bg-sunken p-3">
          <dt className="text-[13px] text-muted">{label}</dt>
          <dd className="num my-1 text-lg font-semibold leading-tight">{value}</dd>
          {note && <dd className="text-[13px] text-muted">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}
