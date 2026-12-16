import type { Report } from '@/api/schemas';
import { cn } from '@/lib/cn';
import { fmt } from '@/lib/format';

/**
 * Airflow run panel. The current backend exposes no Airflow API, so status is derived
 * from report.json: a published report means the last run succeeded; stages come from `timings`.
 */
export function RunStatusCard({ report }: { report: Report }) {
  const stages = Object.entries(report.timings);
  const total = stages.reduce((a, [, s]) => a + s, 0);
  const max = Math.max(...stages.map(([, s]) => s), 1);
  return (
    <section className="card p-4" aria-labelledby="airflow">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="airflow" className="text-[15px]">
            Airflow · last run
          </h2>
          <p className="text-xs text-muted">
            Derived from report.json (created_at, timings). Airflow API not connected.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-risk-low/10 px-2.5 py-1 text-xs font-semibold text-risk-low">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />
          Success
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Item k="Finished" v={fmt.dateTime(report.created_at)} />
        <Item k="Duration" v={fmt.duration(total)} />
        <Item k="Run ID" v={report.run_id.slice(0, 12)} mono />
        <Item k="Data source" v={report.source} />
      </dl>
      <ol className="mt-4 space-y-1.5" aria-label="Pipeline stages">
        {stages.map(([name, s]) => (
          <li
            key={name}
            className="grid grid-cols-[1fr_auto] items-center gap-x-3 text-xs sm:grid-cols-[minmax(0,220px)_1fr_auto]"
          >
            <span className="truncate text-text">{name}</span>
            <span
              aria-hidden="true"
              className="hidden h-1.5 overflow-hidden rounded-full bg-surface-2 sm:block"
            >
              <span
                className={cn('block h-full rounded-full bg-accent/70')}
                style={{ width: `${(s / max) * 100}%` }}
              />
            </span>
            <span className="num text-right text-muted">{fmt.duration(s)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Item({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd className={cn('mt-0.5 font-medium', mono && 'font-mono text-xs')}>{v}</dd>
    </div>
  );
}
