import { useId, useState } from 'react';
import { Maximize2, Minimize2, Search, X } from 'lucide-react';
import { useLinks } from '../../api/client';
import type { Eda, Report, Stage } from '../../api/types';
import { Disclosure, Segmented } from '../../components/ui';
import { compact, duration, number, percent, plural } from '../../lib/format';
import { CsvButton, PanelIcon } from './ReportTools';
import { TEST_COLUMNS, show, value } from './modelMetrics';

type ResourceSample = {
  ram_start_bytes?: number | null; ram_peak_bytes?: number | null; ram_end_bytes?: number | null;
  ram_limit_bytes?: number | null; cpu_avg_pct?: number | null; cpu_peak_pct?: number | null;
  disk_start_free_bytes?: number | null; disk_min_free_bytes?: number | null; disk_end_free_bytes?: number | null;
  cpu_cores?: number; sample_count?: number;
};
type ResourceStage = Stage & { resources?: ResourceSample };
type ResourceReport = Report & {
  after_pipeline?: { ram_bytes?: number | null; ram_limit_bytes?: number | null; disk_free_bytes?: number | null; cpu_cores?: number };
  training?: Report['training'] & { fast_in_memory?: boolean };
};
function gib(n?: number | null) {
  return typeof n === 'number' && Number.isFinite(n) ? number(n / 2**30, 2) + ' ГиБ' : '—';
}
function cpu(n?: number | null) {
  return typeof n === 'number' && Number.isFinite(n) ? number(n, 1) + '%' : '—';
}
function diskDelta(r?: ResourceSample) {
  return r?.disk_start_free_bytes != null && r.disk_min_free_bytes != null
    ? gib(Math.max(0, r.disk_start_free_bytes - r.disk_min_free_bytes)) : '—';
}
function peak(stages: ResourceStage[], key: keyof ResourceSample, min = false) {
  const values = stages.map(s => s.resources?.[key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return values.length ? (min ? Math.min(...values) : Math.max(...values)) : null;
}

const KIND = { spark: 'Spark', ml: 'ML', storage: 'Хранилище' };

function timed(value: number) {
  return Number.isFinite(value) && value >= 0;
}

function clock(value: number) {
  if (!timed(value)) return '—';
  if (value > 0 && value < 0.1) return number(value * 1000) + ' мс';
  return duration(value);
}

const KIND_ORDER = ['spark', 'ml', 'storage'] as const;
const STAGE_METRICS = ['Строк', 'CPU сред. / пик', 'RAM пик', 'RAM конец', 'Диск + пик', 'Свободно в конце'] as const;

function cpuTone(r?: ResourceSample) {
  const peak = r?.cpu_peak_pct;
  return typeof peak === 'number' && Number.isFinite(peak)
    ? peak >= 95 ? 'hot' : peak >= 80 ? 'warn' : 'neutral'
    : 'neutral';
}

function ramTone(r?: ResourceSample) {
  const peak = r?.ram_peak_bytes, limit = r?.ram_limit_bytes;
  if (typeof peak !== 'number' || typeof limit !== 'number' || !Number.isFinite(peak) || !Number.isFinite(limit) || limit <= 0) return 'neutral';
  return peak / limit >= 0.9 ? 'hot' : peak / limit >= 0.75 ? 'warn' : 'neutral';
}

function Stages({ stages, runId }: { stages: ResourceStage[]; runId: string }) {
  const [order, setOrder] = useState<'time' | 'flow'>('time');
  const [kind, setKind] = useState<'all' | Stage['kind']>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const indexed = stages.map((s, index) => ({ ...s, index }));
  const q = query.trim().toLocaleLowerCase('ru');
  const rows = indexed.filter(s => (kind === 'all' || kind === s.kind) && (!q || s.stage.toLocaleLowerCase('ru').includes(q)));
  if (order === 'time') rows.sort((a, b) => (timed(b.seconds) ? b.seconds : -1) - (timed(a.seconds) ? a.seconds : -1));
  const max = Math.max(0, ...stages.map(s => timed(s.seconds) ? s.seconds : 0));
  const total = stages.reduce((sum, s) => sum + (timed(s.seconds) ? s.seconds : 0), 0);
  const hasTime = stages.some(s => timed(s.seconds));
  const measured = stages.some(s => s.resources);
  const filtered = kind !== 'all' || !!q;
  const kindStats = KIND_ORDER.map(k => {
    const items = stages.filter(s => s.kind === k);
    const seconds = items.reduce((sum, s) => sum + (timed(s.seconds) ? s.seconds : 0), 0);
    return { kind: k, count: items.length, seconds, share: total > 0 ? seconds / total : 0 };
  });
  const reset = () => { setKind('all'); setQuery(''); };
  const csv = () => [
    ['Порядок', 'Стадия', 'Тип', 'Время, с', 'Строк', 'Формула', 'Вход', 'Выход',
      'CPU среднее, % лимита', 'CPU пик выборочный, % лимита', 'RAM начало, байт', 'RAM пик, байт',
      'RAM конец, байт', 'RAM лимит, байт', 'Диск свободно начало, байт',
      'Диск свободно минимум, байт', 'Диск свободно конец, байт'],
    ...rows.map(s => [s.index + 1, s.stage, KIND[s.kind], s.seconds, s.rows, s.expression, s.inputs, s.output,
      s.resources?.cpu_avg_pct ?? null, s.resources?.cpu_peak_pct ?? null, s.resources?.ram_start_bytes ?? null,
      s.resources?.ram_peak_bytes ?? null, s.resources?.ram_end_bytes ?? null, s.resources?.ram_limit_bytes ?? null,
      s.resources?.disk_start_free_bytes ?? null, s.resources?.disk_min_free_bytes ?? null, s.resources?.disk_end_free_bytes ?? null]),
  ];
  if (!stages.length) return <p className="mt-5 text-sm text-muted">В отчёте нет данных о времени этапов.</p>;
  return <div className="spark-stages">
    <div className="spark-list-head">
      <div className="spark-list-title">
        <h3>Время по этапам <span className="spark-count num" aria-live="polite">{filtered ? rows.length + ' / ' + stages.length : stages.length}</span></h3>
        <span className="spark-total-badge num" title="Сумма длительностей зафиксированных этапов">Σ {hasTime ? clock(total) : '—'}</span>
      </div>
      <div className="spark-stage-controls">
        <label className="spark-stage-search">
          <Search size={14} aria-hidden />
          <input type="search" value={query} onChange={e => setQuery(e.target.value)}
            aria-label="Фильтр этапов по названию" placeholder="Фильтр этапов" />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="Очистить фильтр этапов"><X size={14} aria-hidden /></button>}
        </label>
        <Segmented label="Порядок стадий" value={order} onChange={setOrder}
          options={[{ value: 'time', label: 'По времени' }, { value: 'flow', label: 'По порядку' }]} />
        {rows.length > 10 && <button type="button" className="report-tool" aria-pressed={expanded}
          title={expanded ? 'Свернуть список этапов' : 'Показать все этапы без прокрутки'} onClick={() => setExpanded(v => !v)}>
          {expanded ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
          {expanded ? 'Компактно' : 'Все ' + rows.length}
        </button>}
        <CsvButton label="Скачать этапы расчёта в CSV" name={'stages-' + runId} rows={csv} />
      </div>
    </div>
    <div className="spark-kind-strip">
      <div className="spark-kind-pills" role="group" aria-label="Фильтр по типу этапа">
        <button type="button" className="spark-kind-pill" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
          Все <b className="num">{stages.length}</b>
        </button>
        {kindStats.map(k => <button key={k.kind} type="button" className="spark-kind-pill" aria-pressed={kind === k.kind}
          onClick={() => setKind(k.kind)} title={KIND[k.kind] + ' · ' + clock(k.seconds) + (total > 0 ? ' (' + percent(k.share, 1) + ')' : '')}>
          <i className="spark-kind-dot" data-kind={k.kind} aria-hidden="true" />
          {KIND[k.kind]} <b className="num">{k.count}</b>{total > 0 && <small className="num">{percent(k.share)}</small>}
        </button>)}
      </div>
      {total > 0 && <div className="spark-breakdown" aria-label="Распределение суммарного времени по типам этапов" role="img">
        {kindStats.filter(k => k.share > 0).map(k => <span key={k.kind} data-kind={k.kind} data-dim={kind !== 'all' && kind !== k.kind}
          style={{ flexGrow: k.seconds }} title={KIND[k.kind] + ' · ' + clock(k.seconds) + ' · ' + percent(k.share, 1)} />)}
      </div>}
    </div>
    <div className="spark-table-shell" data-expanded={expanded || rows.length <= 10}>
      <div className="spark-table-scroll" tabIndex={0} role="region" aria-label="Таблица этапов расчёта">
        <div className="spark-list-cols" aria-hidden="true">
          <div className="spark-cols-main"><span>Этап</span><span>Доля</span><span>Время</span></div>
          <div className="spark-cols-metrics">{STAGE_METRICS.map(label => <span key={label}>{label}</span>)}</div>
        </div>
        <div className="spark-list" role="list" aria-label="Ресурсы и время по этапам">
          {rows.map(s => {
            const width = max > 0 && timed(s.seconds) ? (s.seconds / max) * 100 : 0;
            const share = total > 0 && timed(s.seconds) ? s.seconds / total : null;
            const r = s.resources;
            const diskAdded = r?.disk_start_free_bytes != null && r.disk_min_free_bytes != null
              ? Math.max(0, r.disk_start_free_bytes - r.disk_min_free_bytes) : null;
            const metrics = [
              { label: STAGE_METRICS[0], amount: s.rows == null ? '—' : number(s.rows) },
              { label: STAGE_METRICS[1], amount: cpu(r?.cpu_avg_pct) + ' / ' + cpu(r?.cpu_peak_pct), tone: cpuTone(r), hint: 'CPU среднее / пик (% доступных контейнеру ядер)' },
              { label: STAGE_METRICS[2], amount: gib(r?.ram_peak_bytes), tone: ramTone(r), hint: 'Лимит RAM: ' + gib(r?.ram_limit_bytes) },
              { label: STAGE_METRICS[3], amount: gib(r?.ram_end_bytes) },
              { label: STAGE_METRICS[4], amount: diskDelta(r), tone: diskAdded != null && diskAdded >= 0.5 * 2**30 ? 'accent' : 'neutral', hint: 'Максимальное уменьшение свободного места относительно начала этапа' },
              { label: STAGE_METRICS[5], amount: gib(r?.disk_end_free_bytes) },
            ];
            return (
              <div key={s.index} role="listitem" className="spark-resource-row" data-kind={s.kind}>
                <div className="spark-summary" title={s.stage + ' · ' + KIND[s.kind]}>
                  <span className="spark-stage-id">
                    <span className="spark-stage-idx num">{String(s.index + 1).padStart(2, '0')}</span>
                    <i className="spark-kind-dot" data-kind={s.kind} title={KIND[s.kind]} aria-hidden="true" />
                    <span className="spark-stage-name">{s.stage}</span>
                  </span>
                  <span className="spark-track" aria-hidden="true">
                    <span className="bar-grow" data-kind={s.kind} style={{ width: width + '%', minWidth: width > 0 ? 2 : 0 }} />
                  </span>
                  <span className="spark-clock num" title={timed(s.seconds) ? number(s.seconds, 3) + ' с' : undefined}>
                    <span>{clock(s.seconds)}</span>
                    {share != null && <small className="spark-share" title="Доля суммарного времени этапов">{share > 0 && share < 0.001 ? '<0,1%' : percent(share, 1)}</small>}
                  </span>
                </div>
                <dl className="spark-metrics">
                  {metrics.map(({label, amount, tone, hint}) => <div key={label} className="spark-metric" data-tone={tone ?? 'neutral'} title={hint ?? label + ': ' + amount}>
                    <dt className="spark-metric-label">{label}</dt>
                    <dd className="spark-metric-val num">{amount}</dd>
                  </div>)}
                </dl>
              </div>
            );
          })}
        </div>
        {!rows.length && <div className="spark-empty"><span role="status">Нет этапов по текущему фильтру.</span><button type="button" onClick={reset}>Сбросить</button></div>}
      </div>
    </div>
    <p className="spark-stages-foot">
      Полоса — относительно самого долгого этапа; процент у времени — доля суммы этапов.
      {measured ? ' CPU — доля доступных контейнеру ядер; RAM — cgroup engine (включая page cache); диск — свободное место файловой системы проекта, не только текущего процесса. Пики по замерам раз в секунду.'
        : ' Замеры CPU, RAM и диска появятся после нового расчёта.'}
    </p>
  </div>;
}

// The previous verifier checked eight metrics. Current runs explicitly publish
// checked_metrics (35 Test metrics); Validation and resource costs are not SQL checks.
const legacyChecked = [
  'cost_per_1000', 'sensitivity', 'precision', 'specificity', 'f1', 'brier_score',
  'roc_auc', 'average_precision',
];
const counts = new Set(['n', 'tp', 'tn', 'fp', 'fn']);

function Check({ check, report }: { check: Eda['check']; report: Report }) {
  if (!check || (check.run_id && check.run_id !== report.run_id)) {
    return <details className="spark-check">
      <summary>Сверка Spark SQL <span>Нет результата для этого расчёта</span></summary>
      <p className="mt-2 text-sm text-muted">Команда для запуска в контейнере notebook</p>
      <code className="text-xs">python -m scripts.engine verify</code>
    </details>;
  }
  const models = new Map(report.models.map(m => [m.key, m]));
  const keys = new Set(check.rows.map(row => row.model));
  const complete = models.size === keys.size && keys.size === check.rows.length && [...models.keys()].every(k => keys.has(k));
  const checked = new Set(check.checked_metrics ?? legacyChecked);
  const unavailable = new Set(check.unavailable_report_metrics ?? []);
  const columns = TEST_COLUMNS.filter(c => checked.has(c.key) || unavailable.has(c.key));
  const verified = columns.filter(c => checked.has(c.key) && !unavailable.has(c.key));
  const absolute = check.tolerance;
  const relative = check.relative_tolerance ?? 0;
  let largestValue = 0;
  const cellsMatch = verified.length > 0 && check.rows.every(row => {
    const model = models.get(row.model);
    if (!model) return false;
    return verified.every(c => {
      if (!Object.prototype.hasOwnProperty.call(row, c.key)) return false;
      const actual = row[c.key];
      const expected = value(model, c.key);
      if (actual === null || expected === null) return actual === expected;
      if (typeof actual !== 'number' || !Number.isFinite(actual)) return false;
      const scale = Math.max(Math.abs(actual), Math.abs(expected));
      largestValue = Math.max(largestValue, scale);
      return counts.has(c.key)
        ? actual === expected
        : Math.abs(actual - expected) <= Math.max(absolute, relative * scale);
    });
  });
  const toleranceValid = Number.isFinite(absolute) && absolute >= 0 && Number.isFinite(relative) && relative >= 0;
  const matches = complete && cellsMatch && toleranceValid && Number.isFinite(check.max_difference)
    && check.max_difference >= 0 && check.max_difference <= Math.max(absolute, relative * largestValue);
  const difference = Number.isFinite(check.max_difference) ? check.max_difference.toExponential(1).replace('.', ',') : '—';
  const display = check.rows.slice().sort((a,b) => {
    const x = typeof a.cost_per_1000 === 'number' ? a.cost_per_1000 : Infinity;
    const y = typeof b.cost_per_1000 === 'number' ? b.cost_per_1000 : Infinity;
    return x === y ? 0 : x - y;
  });
  return <details className="spark-check">
    <summary>Сверка Spark SQL
      <span className={matches ? 'text-leaf' : 'text-beet'}>
        {!complete ? 'Разный набор моделей' : !matches ? 'Есть расхождения' : unavailable.size ? 'Частичная сверка' : 'Метрики совпадают'}
      </span>
      <span className="spark-diff">Макс. Δ {difference}</span>
    </summary>
    <div className="spark-verify-info">
      Проверено {verified.length} из {TEST_COLUMNS.length} Test-метрик · {check.rows.length} строк · Допуск {absolute.toExponential(0)}
      {relative > 0 && <> / отн. {relative.toExponential(0)}</>} · Время сверки {clock(check.seconds)}
      {unavailable.size > 0 && <> · Без эталона {unavailable.size}</>}
      {check.forecast && <> · Отдельный прогноз за месяц · проверено {check.forecast.checked_metrics.length} из {TEST_COLUMNS.length} метрик · макс. Δ {check.forecast.max_difference.toExponential(1).replace('.', ',')}</>}
    </div>
    <div className="overflow-x-auto"><table className="spark-sql w-full min-w-[790px]" aria-label="Сверка метрик Spark SQL"
      style={{ minWidth: Math.max(790, 180 + columns.length * 100) }}>
      <thead><tr><th scope="col">Модель</th>{columns.map(c =>
        <th scope="col" key={c.key} className="whitespace-nowrap" title={c.hint + (unavailable.has(c.key) ? ' · эталон отсутствует' : '')}>{c.label}</th>)}</tr></thead>
      <tbody>{display.map(r => <tr key={r.model}>
        <th scope="row">{models.get(r.model)?.name ?? r.model}</th>
        {columns.map(c => {
          const raw = r[c.key];
          const v = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
          return <td key={c.key} title={v === null ? '—' : String(v)}>{show(c.key, v)}</td>;
        })}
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
  const stages: ResourceStage[] = report.stages ?? [];
  const runtime = report as ResourceReport;
  const measured = stages.some(s => s.resources);
  const total = stages.reduce((a, s) => a + (timed(s.seconds) ? s.seconds : 0), 0);
  const nModels = report.models.filter(m => m.kind === 'model').length;
  const analyticsTimed = stages.some(s => s.stage === 'Операционная аналитика' && timed(s.seconds));
  const legacyPartial = !!report.holdout && !analyticsTimed;
  const timingHint = legacyPartial
    ? 'Только записанные этапы: в этом отчёте время операционной аналитики не зафиксировано. Не полное время запуска.'
    : 'Сумма зафиксированных этапов, включая сверку и очистку, если они записаны; без скачивания и ожидания между задачами';
  const stats = [
    ['Строк Parquet', compact(q.rows_raw), number(q.rows_raw)],
    ['После проверки', compact(q.rows_valid), number(q.rows_valid)],
    [local ? 'Потоки Spark' : 'Ядра executor', local ? localThreads ?? c.master : c.executor_cores ?? '—', c.master],
    [local ? 'Память драйвера' : 'Память executor', (local ? c.driver_memory : c.executor_memory) ?? '—'],
    ['Parallelism', number(c.parallelism)],
    ['Shuffle partitions', number(c.shuffle_partitions)],
    ['Доля валидных строк', q.rows_raw > 0 ? percent(q.rows_valid / q.rows_raw, 2) : '—'],
    [legacyPartial ? 'Учтено этапами' : 'Сумма этапов', stages.some(s => timed(s.seconds)) ? clock(total) : '—', timingHint],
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
      {measured && <dl className="spark-stats mt-4">
        <div><dt>Режим ML</dt><dd>{runtime.training?.fast_in_memory ? 'In-memory · процессы' : 'Поэтапный'}</dd></div>
        <div><dt>CPU · пик</dt><dd>{cpu(peak(stages, 'cpu_peak_pct'))}</dd></div>
        <div><dt>RAM · пик</dt><dd>{gib(peak(stages, 'ram_peak_bytes'))}</dd></div>
        <div><dt>RAM · лимит</dt><dd>{gib(peak(stages, 'ram_limit_bytes'))}</dd></div>
        <div><dt>Диск · минимум свободно</dt><dd>{gib(peak(stages, 'disk_min_free_bytes', true))}</dd></div>
        <div><dt>RAM после выхода Spark</dt><dd>{gib(runtime.after_pipeline?.ram_bytes)}</dd></div>
        <div><dt>Диск после расчёта</dt><dd>{gib(runtime.after_pipeline?.disk_free_bytes)}</dd></div>
        <div><dt>CPU · доступно</dt><dd>{peak(stages, 'cpu_cores') ?? '—'}</dd></div>
      </dl>}
      <Stages key={report.run_id} stages={stages} runId={report.run_id} />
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
