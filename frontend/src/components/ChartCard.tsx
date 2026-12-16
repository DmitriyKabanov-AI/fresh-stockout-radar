import { cn } from '@/lib/cn';
import { Skeleton } from './Skeleton';
import { ErrorState } from './States';

interface Props {
  title: string;
  description?: string;
  /** Text alternative for the chart (used as aria-label of the figure). */
  ariaLabel?: string;
  height?: number;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}

/** Card with fixed-height body: skeleton, error and chart share the same box → no layout shift. */
export function ChartCard({
  title,
  description,
  ariaLabel,
  height = 300,
  loading,
  error,
  onRetry,
  actions,
  footer,
  className,
  children,
}: Props) {
  const headingId = `chart-${title.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <section className={cn('card flex flex-col p-4', className)} aria-labelledby={headingId}>
      <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={headingId} className="text-[15px]">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
        </div>
        {actions}
      </header>
      <div style={{ minHeight: height }} className="relative">
        {error ? (
          <ErrorState error={error} onRetry={onRetry} />
        ) : loading ? (
          <div role="status" aria-busy="true">
            <span className="sr-only">Loading chart…</span>
            <Skeleton style={{ height }} className="w-full" />
          </div>
        ) : (
          <figure role="img" aria-label={ariaLabel ?? title} className="m-0">
            {children}
          </figure>
        )}
      </div>
      {footer && <footer className="mt-3 text-xs text-muted">{footer}</footer>}
    </section>
  );
}
