import { useId, useState } from 'react';
import { useLinks } from '../../api/client';
import type { Eda, Report, Stage } from '../../api/types';
import { Disclosure, Segmented } from '../../components/ui';
import { compact, duration, number, percent, plural } from '../../lib/format';
import { CsvButton, PanelIcon } from './ReportTools';

const KIND = { spark: 'Spark', ml: 'ML', storage: 'Хранилище' };

function timed(value: number) {
  return Number.isFinite(value) && value >= 0;
}

function clock(value: number) {
  if (!timed(value)) return '—';
  if (value > 0 && value < 0.1) return number(value * 1000) + ' мс';
  return duration(value);
}

function Stages({ stages, total, runId }: { stages: Stage[]; total: number; runId: string }) {
  const [order, setOrder] = useState<'time' | 'flow'>('time');
  const rows = stages.map((s, index) => ({ ...s, index }));
  if (order === 'time') rows.sort((a, b) => (timed(b.seconds) ? b.seconds : -1) - (timed(a.seconds) ? a.seconds : -1));
  const max = Math.max(...rows.map(s => timed(s.seconds) ? s.seconds : 0));
  const csv = () => [
    ['Порядок', 'Стадия', 'Тип', 'Время, с', 'Строк', 'Формула', 'Вход', 'Выход'],
    ...rows.map(s => [s.index + 1, s.stage, KIND[s.kind], s.seconds, s.rows, s.expression, s.inputs, s.output]),
  ];
  if (!rows.length) return <p className="mt-5 text-sm text-muted">В отчёте нет данных о времени этапов.</p>;
  return <div className="spark-stages">
    <div className="spark-list-head">
      <h3>Время по этапам <span className="num">{rows.length}</span></h3>
      <div className="flex items-center gap-2">
        <Segmented label="Порядок стадий" value={order} onChange={setOrder}
          options={[{ value: 'time', label: 'По времени' }, { value: 'flow', label: 'По порядку' }]} />
        <CsvButton label="Скачать этапы расчёта в CSV" name={'stages-' + runId} rows={csv} />
      </div>
    </div>
    <div className="spark-list">
      {rows.map(s => {
        const width = max > 0 && timed(s.seconds) ? (s.seconds / max) * 100 : 0;
        return <details key={s.index} className="spark-stage">
          <summary className="spark-summary" title={s.stage}>
            <span className="spark-stage-name">{s.stage}</span>
            <span className="spark-track" aria-hidden="true">
              <span className="bar-grow" style={{ width: width + '%', minWidth: width > 0 ? 2 : 0 }} />
            </span>
            <span className="spark-clock" title={timed(s.seconds) ? number(s.seconds, 3) + ' с' : undefined}>{clock(s.seconds)}</span>
          </summary>
          <div className="spark-detail">
            <p><b>{s.stage}</b> · {KIND[s.kind]}{s.rows != null && <> · {number(s.rows)} строк</>}
              {total > 0 && timed(s.seconds) && <> · {percent(s.seconds / total, 2)} времени</>}</p>
            <dl>
              <div><dt>Вход</dt><dd>{s.inputs}</dd></div>
              <div><dt>Формула</dt><dd><code>{s.expression}</code></dd></div>
              <div><dt>Выход</dt><dd>{s.output}</dd></div>
            </dl>
          </div>
        </details>;
      })}
    </div>
  </div>;
}

const checkedColumns = [
  ['cost_per_1000', 'Цена / 1 000', 2], ['sensitivity', 'Sensitivity', 4], ['precision', 'Precision', 4],
  ['specificity', 'Specificity', 4], ['f1', 'F1', 4], ['brier_score', 'Brier', 4],
  ['roc_auc', 'ROC-AUC', 4], ['average_precision', 'AP', 4],
] as const;

function Check({ check, report }: { check: Eda['check']; report: Report }) {
  if (!check || (check.run_id && check.run_id !== report.run_id)) {
    return <details className="spark-check">
      <summary>Сверка Spark SQL <span>Нет результата для этого расчёта</span></summary>
      <p className="mt-2 text-sm text-muted">Команда для запуска в контейнере notebook</p>
      <code className="text-xs">python -m scripts.spark_job_client verify</code>
    </details>;
  }
  const names = new Map(report.models.map(m => [m.key, m.name]));
  const keys = new Set(check.rows.map(row => row.model));
  const complete = names.size === keys.size && keys.size === check.rows.length && [...names.keys()].every(k => keys.has(k));
  const matches = complete && Number.isFinite(check.max_difference) && check.max_difference <= check.tolerance;
  const difference = Number.isFinite(check.max_difference) ? check.max_difference.toExponential(1).replace('.', ',') : '—';
  return <details className="spark-check">
    <summary>Сверка Spark SQL
      <span className={matches ? 'text-leaf' : 'text-beet'}>
        {!complete ? 'Разный набор моделей' : matches ? 'Метрики совпадают' : 'Есть расхождения'}
      </span>
      <span className="spark-diff">Макс. Δ {difference}</span>
    </summary>
    <div className="spark-verify-info">Допуск {check.tolerance.toExponential(0)} · Время сверки {clock(check.seconds)}</div>
    <div className="overflow-x-auto"><table className="spark-sql w-full min-w-[790px]">
      <thead><tr><th scope="col">Модель</th>{checkedColumns.map(([k, label]) => <th scope="col" key={k}>{label}</th>)}</tr></thead>
      <tbody>{check.rows.map(r => <tr key={r.model}>
        <th scope="row">{names.get(r.model) ?? r.model}</th>
        {checkedColumns.map(([k, , digits]) => <td key={k}>{number(r[k] as number | null, digits)}</td>)}
      </tr>)}</tbody>
    </table></div>
    <div className="mt-2"><Disclosure label="Показать SQL">
      <pre className="overflow-x-auto rounded-lg bg-sunken p-4 text-xs leading-relaxed"><code>{check.sql}</code></pre>
    </Disclosure></div>
  </details>;
}

export function SparkPanel({ eda, report }: { eda: Eda; report: Report }) {
  const { data: links } = useLinks();
  const id = useId();
  const { cluster: c, quality: q, hourly_rows, stores, products, download_seconds } = eda.spark;
  const local = /^local(?:\[|$)/.test(c.master);
  const localThreads = /^local\[(\d+)/.exec(c.master)?.[1] ?? (c.master === 'local' ? '1' : null);
  const stages = report.stages ?? [];
  const total = stages.reduce((a, s) => a + (timed(s.seconds) ? s.seconds : 0), 0);
  const nModels = report.models.filter(m => m.kind === 'model').length;
  const stats = [
    ['Строк Parquet', compact(q.rows_raw), number(q.rows_raw)],
    ['После проверки', compact(q.rows_valid), number(q.rows_valid)],
    [local ? 'Потоки Spark' : 'Ядра executor', local ? localThreads ?? c.master : c.executor_cores ?? '—', c.master],
    [local ? 'Память драйвера' : 'Память executor', (local ? c.driver_memory : c.executor_memory) ?? '—'],
    ['Parallelism', number(c.parallelism)],
    ['Shuffle partitions', number(c.shuffle_partitions)],
    ['Доля валидных строк', q.rows_raw > 0 ? percent(q.rows_valid / q.rows_raw, 2) : '—'],
    ['Сумма этапов', stages.some(s => timed(s.seconds)) ? clock(total) : '—', 'По журналу этапов, без загрузки датасета и сверки SQL'],
  ];
  const services = ([['Spark Master', links?.spark], ['Airflow', links?.airflow], ['JupyterLab', links?.jupyter],
    ['ClickHouse', links?.clickhouse], ['Документация API', links?.api]] as const).filter(([, url]) => url);
  return (
    <section className="report-glass spark-panel" id="spark" aria-labelledby={id}>
      <div className="report-head">
        <div className="spark-heading">
          <h2 className="report-title" id={id}><PanelIcon spark />Spark · Как это считалось</h2>
          <span className="spark-mode">{local ? 'local' : 'cluster'}</span>
          <span className="spark-version">Spark {c.spark_version}</span>
        </div>
        <span className="spark-context">Расчёт <code>{report.run_id.slice(0, 8)}</code> · {nModels} {plural(nModels, 'модель', 'модели', 'моделей')}</span>
      </div>
      <dl className="spark-stats">{stats.map(([label, value, title]) =>
        <div key={label} title={title}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <Stages key={report.run_id} stages={stages} total={total} runId={report.run_id} />
      <div className="spark-meta">
        <span title={number(hourly_rows)}>Почасовых строк <b>{compact(hourly_rows)}</b></span>
        <span>Магазинов <b>{number(stores)}</b></span><span>Товаров <b>{number(products)}</b></span>
        {download_seconds != null && <span>Загрузка датасета <b>{clock(download_seconds)}</b></span>}
        {!local && <span>Драйвер <b>{c.driver_memory ?? '—'}</b></span>}
      </div>
      <Check check={eda.check} report={report} />
      <div className="spark-footer">
        <p>Master <code>{c.master}</code> · App ID <code>{c.app_id}</code></p>
        {services.length > 0 && <div className="spark-links">{services.map(([name, url]) =>
          <a key={name} href={url} target="_blank" rel="noreferrer">{name}<span aria-hidden> ↗</span></a>)}</div>}
      </div>
    </section>
  );
}
