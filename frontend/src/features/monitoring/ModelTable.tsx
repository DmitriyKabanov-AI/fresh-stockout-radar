import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ModelRow, Report } from '../../api/types';
import { ripple } from '../../components/ui';
import { number, percent } from '../../lib/format';
import { modelColor, chartColors, useTheme } from '../../lib/theme';
import { leaders } from './selection';
import { ExcelButton, PanelIcon } from './ReportTools';
import { COLUMNS, comparisonRows, missingMetric, show, sortModels, value, relativeCost, visibleColumns, type MetricKey } from './modelMetrics';

export { COLUMNS, sortModels } from './modelMetrics';

const shortNames: Record<string, string> = {
  logreg: 'LogReg',
  sklearn_rf: 'RF · sklearn',
  random_forest: 'RF · XGBoost',
  gaussian_nb: 'Gaussian NB',
  history: 'Дефицит за 28 дней',
};

function delta(row: ModelRow, models: ModelRow[]) {
  if (row.key === 'never') return 'база';
  const d = relativeCost(row, models);
  if (d == null) return '—';
  return (d > 0 ? '+' : '') + percent(d, 1);
}

const descriptions: Record<string, string> = {
  catboost: 'Градиентный бустинг', lightgbm: 'Градиентный бустинг', xgboost: 'Градиентный бустинг',
  random_forest: 'XGBRFClassifier', sklearn_rf: 'Случайный лес', extra_trees: 'Случайные разбиения',
  decision_tree: 'Дерево решений', logreg: 'Логистическая регрессия',
  sgd: 'Линейная SGD / Elastic Net', gaussian_nb: 'Наивный Байес',
};
function ModelName({
  row,
  active,
  onSelect,
  winner,
}: {
  row: ModelRow;
  winner: boolean;
  active: boolean;
  onSelect: () => void;
}) {
  const palette = chartColors(useTheme());
  const trained = row.kind === 'model';
  return (
    <button
      type="button"
      className="mc-btn press"
      onPointerDown={ripple}
      title={row.name + (winner ? ' · Минимальная цена на тесте' : '')}
      aria-label={row.name}
      aria-pressed={active}
      onClick={onSelect}
    >
      <span className="mc-face">
        <span
          className="mc-mark"
          style={trained ? { background: modelColor(row.key, palette) } : undefined}
        />
        <span className="mc-label">
          <b>
            {shortNames[row.key] ?? row.name}
            {winner && (
              <span className="mc-star" aria-hidden>
                {' '}
                ★
              </span>
            )}
          </b>
          <small>
            {row.champion
              ? 'Рабочая модель'
              : !trained
                ? 'Базовое правило'
                : descriptions[row.key] ?? 'Обученная модель'}
          </small>
        </span>
      </span>
    </button>
  );
}

interface Props {
  report: Report;
  selected: string;
  onSelect: (key: string) => void;
}

export function ModelTable({ report, selected, onSelect }: Props) {
  const { cost } = report;
  const models = useMemo(() => comparisonRows(report), [report]);
  const [all, setAll] = useState(false);
  const [width, setWidth] = useState(1180);
  const wrap = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = wrap.current!;
    const measure = () => { if (node.clientWidth) setWidth(node.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const [sort, setSort] = useState<MetricKey>('cost_per_1000');
  const [reverse, setReverse] = useState(false);
  const id = useId();
  const rows = sortModels(models, sort, reverse);
  const columns = visibleColumns(width, all, sort);
  const cheapest = leaders(models);
  const ranked = models.filter((m) => m.kind === 'model');
  const best = Object.fromEntries(
    columns.map((c) => {
      const values = ranked.map((m) => value(m, c.key)).filter((v): v is number => v !== null);
      // A single observation or a tie across every candidate cannot distinguish leaders.
      if (new Set(values).size < 2) return [c.key, null];
      return [c.key, c.better === 'low' ? Math.min(...values) : Math.max(...values)];
    }),
  );
  const ascending = (COLUMNS.find((c) => c.key === sort)!.better !== 'high') !== reverse;
  const current = models.find((m) => m.key === selected);
  const arrow = ascending ? '↑' : '↓';
  const chooseSort = (key: MetricKey) => {
    setReverse(key === sort && !reverse);
    setSort(key);
  };
  const exportRows = () => [
    [
      'Модель',
      'Тип',
      'Рабочая модель',
      'Δ к правилу «Всегда хватит», %',
      ...COLUMNS.map((c) =>
        c.key === 'train_seconds' ? 'Обучение, с' : c.key === 'size_bytes' ? 'Размер, байт' : c.label,
      ),
    ],
    ...rows.map((m) => [
      m.name,
      m.kind,
      m.champion ? 'Да' : 'Нет',
      relativeCost(m, models) == null ? 'н/о' : relativeCost(m, models)! * 100,
      ...COLUMNS.map((c) => value(m, c.key) ?? missingMetric(m, c.key).label),
    ]),
  ];

  return (
    <section className="report-glass mc-comparison" aria-labelledby={id}>
      <div className="report-head">
        <div>
          <h2 className="report-title" id={id}>
            <PanelIcon />
            Сравнение всех моделей
          </h2>
          <div className="mc-settings num">
            <span>
              Порог <b>{percent(cost.threshold, 1)}</b>
            </span>
            <span>
              Пропуск <b>{number(cost.fn, Number.isInteger(cost.fn) ? 0 : 2)}</b>
            </span>
            <span>
              Ложная тревога <b>{number(cost.fp, Number.isInteger(cost.fp) ? 0 : 2)}</b>
            </span>
          </div>
        </div>
        <div className="mc-tools">
          <div className="mc-sorting">
            <button
              type="button"
              className="mc-direction"
              aria-label="Изменить направление сортировки"
              title={ascending ? 'По возрастанию' : 'По убыванию'}
              onClick={() => setReverse(!reverse)}
            >
              {arrow}
            </button>
            <select
              aria-label="Сортировка моделей"
              style={{ maxWidth: 'min(230px, 55vw)' }}
              value={sort}
              onChange={(e) => chooseSort(e.target.value as MetricKey)}
            >
              {COLUMNS.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="report-tool"
            aria-pressed={all}
            aria-expanded={all}
            aria-controls={id + '-table'}
            onClick={() => {
              if (wrap.current) wrap.current.scrollLeft = 0;
              setAll(!all);
            }}
          >
            {all ? 'Свернуть' : 'Все метрики'}
          </button>
          <ExcelButton label="Скачать все метрики в Excel" name={'models-' + report.run_id} rows={exportRows}
            options={{ sheetName: 'Метрики моделей', freezeColumns: 1 }} />
        </div>
      </div>
      <div ref={wrap} className="mc-table-wrap" tabIndex={0}
        aria-label={all ? 'Все метрики, горизонтальная прокрутка' : 'Основные метрики'}>
        <table id={id + '-table'} className="mc-table" aria-label="Сравнение всех моделей" role="table" data-full={all}>
          <colgroup>
            <col className="mc-model-col" />
            {columns.map((c) => (
              <col key={c.key} className={'mc-col-' + c.key}
                style={all ? { width: c.priority >= 60 ? 96 : 83 } : undefined} />
            ))}
          </colgroup>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" className="mc-model-cell" role="columnheader">
                Модель
              </th>
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  role="columnheader"
                  aria-label={c.label}
                  aria-sort={sort === c.key ? (ascending ? 'ascending' : 'descending') : 'none'}
                >
                  <button
                    type="button"
                    aria-label={c.label}
                    title={c.label + ' · ' + c.hint}
                    onClick={() => chooseSort(c.key)}
                  >
                    {sort === c.key && <span aria-hidden>{arrow} </span>}
                    {c.short}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((m, index) => {
              const active = selected === m.key;
              return (
                <tr
                  key={m.key}
                  role="row"
                  data-active={active}
                  data-kind={m.kind}
                  className={index === ranked.length ? 'mc-divider' : ''}
                  onClick={(e) => {
                    if (!(e.target as Element).closest('button') && !window.getSelection()?.toString())
                      onSelect(m.key);
                  }}
                >
                  <th className="mc-model-cell" scope="row" role="rowheader">
                    <ModelName
                      row={m}
                      winner={cheapest.has(m.key)}
                      active={active}
                      onSelect={() => onSelect(m.key)}
                    />
                  </th>
                  {columns.map((c) => {
                    const v = value(m, c.key);
                    const missing = v === null ? missingMetric(m, c.key) : null;
                    const top = m.kind === 'model' && c.better !== 'neutral' && v !== null && v === best[c.key];
                    return (
                      <td
                        key={c.key}
                        role="cell"
                        data-label={c.label}
                        data-col={c.key}
                        data-best={top}
                        title={
                          c.label +
                          ' · ' +
                          (missing?.hint ?? (c.key === 'size_bytes' ? number(v) + ' байт' : number(v, 6)))
                        }
                      >
                        <span className="mc-value">{missing?.label ?? show(c.key, v)}</span>
                        {c.key === 'cost_per_1000' && <small className="mc-delta">{delta(m, models)}</small>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mc-foot">
        <div className="mc-legend">
          <span>Лучшее среди моделей</span>
          <span>{ranked.length} моделей · {models.length - ranked.length} правил · {columns.length} из {COLUMNS.length} метрик</span>
          <span>Δ к правилу «Всегда хватит»</span>
          <span>Прогноз · позиции с дефицитом за день</span>
          <span title="Для начала дефицита и спроса каждая строка использует свою регрессию с учётом риска.">
            {report.models.every(m => m.numeric) ? 'Часы и спрос · ML Test' : 'Для всех регрессий нужен новый расчёт'}
          </span>
          <span title="Причина указана в подсказке ячейки">н/о · не определено</span>
        </div>
        {current && (
          <div className="mc-focus num" aria-live="polite">
            <b>{shortNames[current.key] ?? current.name}</b>
            <span>
              Предупреждения <b>{percent(current.metrics.alert_share, 1)}</b>
            </span>
            <span>
              Пропуски <b>{number(current.metrics.fn)}</b>
            </span>
            <span>
              Ложные тревоги <b>{number(current.metrics.fp)}</b>
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
