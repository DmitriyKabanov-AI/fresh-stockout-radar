import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ModelRow, Report } from '../../api/types';
import { ripple } from '../../components/ui';
import { number, percent } from '../../lib/format';
import { modelColor, chartColors, useTheme } from '../../lib/theme';
import { leaders } from './selection';
import { CsvButton, PanelIcon } from './ReportTools';
import { COLUMNS, show, sortModels, value, visibleColumns, type MetricKey } from './modelMetrics';

export { COLUMNS, sortModels } from './modelMetrics';

const shortNames: Record<string, string> = {
  logreg: 'LogReg',
  history: 'Дефицит за 28 дней',
};

function delta(row: ModelRow) {
  if (row.key === 'never') return 'база';
  const d = row.cost_delta;
  if (d == null) return '—';
  return (d > 0 ? '+' : '') + percent(d, 1);
}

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
              ? 'Выбор на валидации'
              : !trained
                ? 'Базовое правило'
                : row.key === 'random_forest'
                  ? 'XGBRFClassifier'
                  : row.key === 'logreg'
                    ? 'Логистическая регрессия'
                    : ['catboost', 'lightgbm', 'xgboost'].includes(row.key)
                      ? 'Градиентный бустинг'
                      : 'Обученная модель'}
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
  const { models, cost } = report;
  const [sort, setSort] = useState<MetricKey>('cost_per_1000');
  const [reverse, setReverse] = useState(false);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1280);
  const id = useId();
  useLayoutEffect(() => {
    const node = box.current!;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const rows = sortModels(models, sort, reverse);
  const columns = visibleColumns(width, all, sort);
  const cheapest = leaders(models);
  const ranked = models.filter((m) => m.kind === 'model');
  const best = Object.fromEntries(
    columns.map((c) => {
      const values = ranked.map((m) => value(m, c.key)).filter((v): v is number => v !== null);
      return [c.key, c.better === 'low' ? Math.min(...values) : Math.max(...values)];
    }),
  );
  const ascending = (COLUMNS.find((c) => c.key === sort)!.better === 'low') !== reverse;
  const current = models.find((m) => m.key === selected);
  const arrow = ascending ? '↑' : '↓';
  const chooseSort = (key: MetricKey) => {
    setReverse(key === sort && !reverse);
    setSort(key);
  };
  const csv = () => [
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
      m.cost_delta == null ? null : m.cost_delta * 100,
      ...COLUMNS.map((c) => value(m, c.key)),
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
            className="report-tool"
            type="button"
            aria-pressed={all}
            title={all ? 'Вернуть краткую таблицу' : 'Показать все метрики'}
            onClick={() => {
              setAll(!all);
              if (box.current) box.current.scrollLeft = 0;
            }}
          >
            {all ? 'Кратко' : 'Все ' + COLUMNS.length}
          </button>
          <CsvButton label="Скачать все метрики в CSV" name={'models-' + report.run_id} rows={csv} />
        </div>
      </div>
      <div className="mc-table-wrap" ref={box} tabIndex={all && width < 1300 && width >= 600 ? 0 : undefined}>
        <table className="mc-table" aria-label="Сравнение всех моделей" role="table" data-full={all}>
          <colgroup>
            <col className="mc-model-col" />
            {columns.map((c) => (
              <col key={c.key} className={'mc-col-' + c.key} />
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
                    const top = m.kind === 'model' && v !== null && v === best[c.key];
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
                          (v === null ? '—' : c.key === 'size_bytes' ? number(v) + ' байт' : number(v, 6))
                        }
                      >
                        <span className="mc-value">{show(c.key, v)}</span>
                        {c.key === 'cost_per_1000' && <small className="mc-delta">{delta(m)}</small>}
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
          <span>Δ к правилу «Всегда хватит»</span>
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
