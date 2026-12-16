import { motion } from 'framer-motion';
import { cn } from '@/lib/cn';
import { listVariants, rowVariants } from '@/lib/motion';
import { Skeleton } from './Skeleton';
import { EmptyState, ErrorState } from './States';

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  align?: 'left' | 'right';
  /** If set, header becomes a sort button for this key (backend sorts DESC only). */
  sortKey?: string;
  className?: string;
  /** Hide on narrow screens. */
  hideBelow?: 'sm' | 'md' | 'lg';
}

interface Props<T> {
  caption: string;
  columns: Column<T>[];
  rows: T[] | undefined;
  getRowId: (row: T) => string;
  loading?: boolean;
  fetching?: boolean;
  error?: unknown;
  onRetry?: () => void;
  sort?: string;
  onSort?: (key: string) => void;
  onRowClick?: (row: T) => void;
  rowLabel?: (row: T) => string;
  skeletonRows?: number;
  empty?: React.ReactNode;
  dense?: boolean;
}

const hide = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' };

export function DataTable<T>({
  caption,
  columns,
  rows,
  getRowId,
  loading,
  fetching,
  error,
  onRetry,
  sort,
  onSort,
  onRowClick,
  rowLabel,
  skeletonRows = 10,
  empty,
  dense,
}: Props<T>) {
  const rowH = dense ? 'h-10' : 'h-12';
  if (error && !rows) return <ErrorState error={error} onRetry={onRetry} />;

  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse text-sm" aria-busy={loading || fetching}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border text-xs text-muted">
            {columns.map((c) => {
              const active = c.sortKey && c.sortKey === sort;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={c.sortKey ? (active ? 'descending' : 'none') : undefined}
                  className={cn(
                    'px-3 py-2 font-medium',
                    c.align === 'right' ? 'text-right' : 'text-left',
                    c.hideBelow && hide[c.hideBelow],
                    c.className,
                  )}
                >
                  {c.sortKey && onSort ? (
                    <button
                      type="button"
                      onClick={() => onSort(c.sortKey!)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded hover:text-text',
                        active && 'text-text',
                      )}
                      aria-label={`Sort by ${c.header}, highest first`}
                    >
                      {c.header}
                      <span aria-hidden="true" className={cn('text-[10px]', !active && 'opacity-30')}>
                        ▼
                      </span>
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        {loading && !rows ? (
          <tbody>
            {Array.from({ length: skeletonRows }, (_, i) => (
              <tr key={i} className={cn('border-b border-border/70', rowH)}>
                {columns.map((c) => (
                  <td key={c.key} className={cn('px-3', c.hideBelow && hide[c.hideBelow])}>
                    <Skeleton className="h-3.5 w-full max-w-[120px]" />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ) : (
          <motion.tbody
            variants={listVariants}
            initial="initial"
            animate="animate"
            key={rows?.map(getRowId).join('|').slice(0, 200)}
          >
            {rows?.map((r) => (
              <motion.tr
                key={getRowId(r)}
                variants={rowVariants}
                className={cn(
                  'border-b border-border/70 transition-colors duration-fast',
                  rowH,
                  onRowClick && 'cursor-pointer hover:bg-surface-2 focus-visible:bg-surface-2',
                )}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onRowClick(r);
                        }
                      }
                    : undefined
                }
                tabIndex={onRowClick ? 0 : undefined}
                aria-label={rowLabel?.(r)}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={cn(
                      'whitespace-nowrap px-3',
                      c.align === 'right' && 'num text-right',
                      c.hideBelow && hide[c.hideBelow],
                      c.className,
                    )}
                  >
                    {c.cell(r)}
                  </td>
                ))}
              </motion.tr>
            ))}
          </motion.tbody>
        )}
      </table>
      {rows &&
        rows.length === 0 &&
        (empty ?? (
          <EmptyState title="No items match">Try a lower probability threshold or clear filters.</EmptyState>
        ))}
      {fetching && rows && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden"
        >
          <div className="skeleton h-full w-full" />
        </div>
      )}
    </div>
  );
}
