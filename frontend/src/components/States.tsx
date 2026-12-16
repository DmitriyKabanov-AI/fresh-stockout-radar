import { ApiError } from '@/api/client';
import { cn } from '@/lib/cn';

function Icon({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-6 w-6"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

interface BoxProps {
  title: string;
  children?: React.ReactNode;
  icon: string;
  tone?: 'muted' | 'error';
  action?: React.ReactNode;
  className?: string;
  role?: string;
}

function StateBox({ title, children, icon, tone = 'muted', action, className, role }: BoxProps) {
  return (
    <div
      role={role}
      className={cn('flex flex-col items-center justify-center gap-2 px-4 py-10 text-center', className)}
    >
      <div
        className={cn(
          'rounded-full p-2',
          tone === 'error' ? 'bg-risk-critical/10 text-risk-critical' : 'bg-surface-2 text-muted',
        )}
      >
        <Icon d={icon} />
      </div>
      <p className="text-sm font-semibold text-text">{title}</p>
      {children && <div className="max-w-md text-sm text-muted">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function EmptyState({ title = 'Nothing here', children, action, className }: Partial<BoxProps>) {
  return (
    <StateBox
      title={title}
      icon="M3 7h18M5 7l1 12h12l1-12M9 11v4m6-4v4"
      action={action}
      className={className}
    >
      {children}
    </StateBox>
  );
}

/** Feature that the current backend version cannot serve. Says so plainly instead of faking data. */
export function UnavailableState({
  title = 'Not available in this API version',
  children,
  className,
}: Partial<BoxProps>) {
  return (
    <StateBox
      title={title}
      icon="M12 8v5m0 3h.01M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"
      className={className}
    >
      {children}
    </StateBox>
  );
}

export function errorText(error: unknown): { title: string; body: string } {
  if (error instanceof ApiError) {
    if (error.noReport)
      return { title: 'No forecast yet', body: 'The backend has no report. Run the pipeline, then retry.' };
    if (error.staleRun)
      return { title: 'Forecast was updated', body: 'A new run was published. Reloading data…' };
    if (error.offline) return { title: 'No connection to the API', body: error.message };
    if (error.kind === 'parse') return { title: 'Unexpected response', body: error.message };
    return { title: 'Request failed', body: error.message };
  }
  return { title: 'Something went wrong', body: error instanceof Error ? error.message : 'Unknown error' };
}

export function ErrorState({
  error,
  onRetry,
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  className?: string;
}) {
  const t = errorText(error);
  return (
    <StateBox
      role="alert"
      title={t.title}
      tone="error"
      icon="M12 9v4m0 4h.01M4.9 19h14.2a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0L3.2 16a2 2 0 0 0 1.7 3Z"
      className={className}
      action={
        onRetry && (
          <button type="button" className="btn" onClick={onRetry}>
            Retry
          </button>
        )
      }
    >
      {t.body}
    </StateBox>
  );
}
