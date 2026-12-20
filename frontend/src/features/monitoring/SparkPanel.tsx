import { motion } from 'framer-motion';
import { useState } from 'react';
import { useLinks } from '../../api/client';
import type { Eda, Report, Stage } from '../../api/types';
import { Disclosure, Facts, Panel, Segmented, buttonClass, ripple } from '../../components/ui';
import { compact, duration, number, percent } from '../../lib/format';

const KIND: Record<Stage['kind'], [string, string]> = {
  spark: ['Spark', 'var(--s2)'], ml: ['ML', 'var(--s1)'], storage: ['Хранилище', 'var(--s3)'],
};
const FLOW = ['Parquet', 'Spark', '4 модели', 'ClickHouse', 'FastAPI', 'React'];

function Stages({ stages }: { stages: Stage[] }) {
  const [order, setOrder] = useState<'time' | 'flow'>('flow');
  const rows = order === 'time' ? [...stages].sort((a, b) => b.seconds - a.seconds) : stages;
  const max = Math.max(...stages.map((s) => s.seconds), 0.001);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl">Как считались признаки и метрики</h3>
        <Segmented label="Порядок стадий" value={order} onChange={setOrder} options={[{ value: 'flow', label: 'По ходу расчёта' }, { value: 'time', label: 'По времени' }]} />
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-sm">
        <thead><tr className="border-b border-line">
          <th className="th pl-0">Стадия</th><th className="th">Формула</th><th className="th">Вход</th><th className="th">Выход</th>
          <th className="th text-right">Строк</th><th className="th w-48">Время</th>
        </tr></thead>
        <tbody>{rows.map((s) => (
          <motion.tr layout="position" transition={{ duration: 0.25 }} key={s.stage} className="border-b border-line/60 transition-colors duration-200 hover:bg-sunken">
            <td className="td pl-0"><span className="font-medium">{s.stage}</span><span className="block text-[13px] text-muted">{KIND[s.kind][0]}</span></td>
            <td className="td max-w-72"><code className="text-[13px] break-words">{s.expression}</code></td>
            <td className="td text-muted">{s.inputs}</td><td className="td text-muted">{s.output}</td>
            <td className="td num text-right">{s.rows === null ? '—' : compact(s.rows)}</td>
            <td className="td"><div className="num">{duration(s.seconds)}</div>
              <div className="mt-1 h-1.5"><div className="bar-grow h-full min-w-[2px] origin-left rounded-r"
                style={{ background: KIND[s.kind][1], width: `${(s.seconds / max) * 100}%` }} /></div></td>
          </motion.tr>))}</tbody>
      </table></div>
    </>
  );
}

function Check({ eda, report }: { eda: Eda; report: Report }) {
  if (!eda.check) return <p className="text-sm text-muted">Сверка Spark SQL для этого расчёта ещё не выполнена. Запустите <code>python -m scripts.cli verify</code> в контейнере notebook.</p>;
  const names = Object.fromEntries(report.models.map((m) => [m.key, m.name]));
  const cols = [['cost_per_1000', 'Цена / 1000', 0], ['sensitivity', 'Sensitivity', 4], ['precision', 'Precision', 4], ['specificity', 'Specificity', 4],
    ['f1', 'F1', 4], ['brier_score', 'Brier', 4], ['roc_auc', 'ROC-AUC', 4], ['average_precision', 'AP', 4]] as const;
  return (
    <>
      <h3 className="text-xl">Те же метрики, пересчитанные в Spark SQL</h3>
      <p className="mb-3 mt-1 text-sm text-muted">Совпадают с таблицей моделей: наибольшее расхождение {eda.check.max_difference.toExponential(1).replace('.', ',')}.</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-sm">
        <thead><tr className="border-b border-line"><th className="th pl-0">Модель</th>{cols.map(([k, l]) => <th key={k} className="th text-right">{l}</th>)}</tr></thead>
        <tbody>{eda.check.rows.map((r) => (
          <tr key={r.model} className="border-b border-line/60"><td className="td pl-0 font-medium">{names[r.model]}</td>
            {cols.map(([k, , d]) => <td key={k} className="td num text-right">{number(r[k] as number | null, d)}</td>)}</tr>))}</tbody>
      </table></div>
      <div className="mt-3"><Disclosure label="Показать SQL"><pre className="overflow-x-auto rounded-md bg-sunken p-4 text-[13px] leading-relaxed"><code>{eda.check.sql}</code></pre></Disclosure></div>
    </>
  );
}

export function SparkPanel({ eda, report }: { eda: Eda; report: Report }) {
  const { data: links } = useLinks();
  const { cluster, quality, ...meta } = eda.spark;
  const standalone = cluster.master.startsWith('spark://');
  const total = report.stages.reduce((a, s) => a + s.seconds, 0);
  const services = ([['Spark Master', links?.spark], ['Airflow', links?.airflow], ['JupyterLab', links?.jupyter], ['ClickHouse', links?.clickhouse], ['Документация API', links?.api]] as const)
    .filter((x): x is readonly [typeof x[0], string] => !!x[1]);
  return (
    <Panel id="spark" title="Apache Spark: как это считалось" note="Фактические параметры завершённого расчёта, а не текущие ресурсы сервера."
      action={<p className="num rounded bg-leaf-soft px-2.5 py-1 text-sm font-medium text-leaf">Spark {cluster.spark_version}, {standalone ? 'кластер Standalone' : 'локальный режим'}</p>}>
      <ol className="mb-6 flex flex-wrap items-center gap-y-2 text-sm">
        {FLOW.map((step, i) => (
          <li key={step} className="flex items-center">
            {i > 0 && <span aria-hidden className="mx-1 h-0.5 w-5 bg-line sm:w-9" />}
            <span className="rounded bg-sunken px-3 py-1.5 font-medium">{step}</span>
          </li>
        ))}
      </ol>
      <Facts className="mb-8 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6" items={[
        ['Строк Parquet', compact(quality.rows_raw)], ['После проверки', compact(quality.rows_valid)], ['Почасовых строк', compact(meta.hourly_rows)],
        ['Доля валидных', percent(quality.rows_valid / quality.rows_raw, 2)], ['Магазины / товары', `${number(meta.stores)} / ${number(meta.products)}`], ['Сумма этапов', duration(total)],
        ['Ядра исполнителя', cluster.executor_cores ?? '—'], ['Память исполнителя', cluster.executor_memory ?? '—'], ['Память драйвера', cluster.driver_memory ?? '—'],
        ['Параллелизм', cluster.parallelism], ['Разделы shuffle', cluster.shuffle_partitions], ['Загрузка датасета', duration(meta.download_seconds)],
      ]} />
      <Stages stages={report.stages} />
      <div className="mt-8"><Check eda={eda} report={report} /></div>
      <p className="mt-6 text-[13px] text-muted">Приложение <code>{cluster.app_id}</code>, мастер <code>{cluster.master}</code>. На драйвер возвращаются только агрегаты.</p>
      {services.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{services.map(([name, url]) =>
        <a key={name} href={url} target="_blank" rel="noreferrer" onPointerDown={ripple} className={buttonClass()}>{name}</a>)}</div>}
    </Panel>
  );
}
