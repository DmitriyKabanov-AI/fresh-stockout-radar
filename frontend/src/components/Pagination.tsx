import { fmt } from '@/lib/format';

interface Props {
  total: number;
  limit: number;
  offset: number;
  onChange: (offset: number) => void;
  onLimit?: (limit: number) => void;
  limits?: number[];
}

export function Pagination({ total, limit, offset, onChange, onLimit, limits = [25, 50, 100, 200] }: Props) {
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.max(1, Math.ceil(total / limit));
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(total, offset + limit);
  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 text-sm"
    >
      <p className="text-muted" aria-live="polite">
        <span className="num">
          {fmt.int(from)}–{fmt.int(to)}
        </span>{' '}
        of <span className="num">{fmt.int(total)}</span>
      </p>
      <div className="flex items-center gap-2">
        {onLimit && (
          <label className="flex items-center gap-1.5 text-muted">
            <span className="hidden sm:inline">Rows</span>
            <select
              className="input h-8 w-[72px]"
              value={limit}
              onChange={(e) => onLimit(Number(e.target.value))}
              aria-label="Rows per page"
            >
              {limits.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          className="btn h-8"
          onClick={() => onChange(Math.max(0, offset - limit))}
          disabled={page <= 1}
        >
          Prev
        </button>
        <span className="num min-w-[64px] text-center text-muted">
          {fmt.int(page)} / {fmt.int(pages)}
        </span>
        <button
          type="button"
          className="btn h-8"
          onClick={() => onChange(offset + limit)}
          disabled={page >= pages}
        >
          Next
        </button>
      </div>
    </nav>
  );
}
