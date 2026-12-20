import { motion } from 'framer-motion';
import { useState } from 'react';
import type { ModelMetrics, ModelRow } from '../../api/types';
import { ripple } from '../../components/ui';
import { bytes, duration, number, percent } from '../../lib/format';

type Key = keyof ModelMetrics | 'train_seconds' | 'size_bytes';
interface Column { key: Key; label: string; hint: string; better: 'low' | 'high'; digits?: number }

export const COLUMNS: Column[] = [
  { key: 'cost_per_1000', label: 'Цена / 1000', hint: 'Цена ошибок на 1000 прогнозов', better: 'low', digits: 0 },
  { key: 'sensitivity', label: 'Sensitivity / TPR', hint: 'Доля дефицитов, о которых предупредили', better: 'high' },
  { key: 'precision', label: 'Precision (+)', hint: 'Доля предупреждений, которые сбылись', better: 'high' },
  { key: 'average_precision', label: 'Average Precision', hint: 'Площадь под кривой precision–recall', better: 'high' },
  { key: 'roc_auc', label: 'ROC-AUC', hint: 'Качество ранжирования по риску', better: 'high' },
  { key: 'f1', label: 'F1', hint: 'Баланс precision и recall', better: 'high' },
  { key: 'specificity', label: 'Specificity / TNR', hint: 'Доля верно пропущенных позиций без дефицита', better: 'high' },
  { key: 'npv', label: 'NPV', hint: 'Доля верных среди прогнозов «хватит»', better: 'high' },
  { key: 'mcc', label: 'MCC', hint: 'Коэффициент корреляции Мэтьюса', better: 'high' },
  { key: 'brier_score', label: 'Brier Score', hint: 'Средний квадрат ошибки вероятности', better: 'low' },
  { key: 'brier_skill_score', label: 'Brier Skill Score', hint: 'Выигрыш по Brier против постоянной доли', better: 'high' },
  { key: 'ece', label: 'ECE', hint: 'Ошибка калибровки вероятностей', better: 'low' },
  { key: 'f05', label: 'F0.5, дефицит', hint: 'F-мера с упором на precision', better: 'high' },
  { key: 'f2', label: 'F2.0, дефицит', hint: 'F-мера с упором на recall', better: 'high' },
  { key: 'f05_neg', label: 'F0.5, наличие', hint: 'То же для класса «хватит»', better: 'high' },
  { key: 'f2_neg', label: 'F2.0, наличие', hint: 'То же для класса «хватит»', better: 'high' },
  { key: 'train_seconds', label: 'Время обучения', hint: 'Без подготовки признаков', better: 'low' },
  { key: 'size_bytes', label: 'Размер модели', hint: 'Файл на диске', better: 'low' },
];

const value = (m: ModelRow, key: Key): number | null =>
  key === 'train_seconds' || key === 'size_bytes' ? m[key] : m.metrics[key];

const show = (c: Column, v: number | null) =>
  c.key === 'train_seconds' ? duration(v) : c.key === 'size_bytes' ? bytes(v) : number(v, c.digits ?? 4);

export function sortModels(models: ModelRow[], key: Key): ModelRow[] {
  const column = COLUMNS.find((c) => c.key === key)!;
  const sign = column.better === 'low' ? 1 : -1;
  // Базовые правила всегда ниже моделей; пустые значения — в конце своей группы.
  return [...models].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'model' ? -1 : 1;
    const x = value(a, key);
    const y = value(b, key);
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return sign * (x - y);
  });
}

export function ModelTable({ models, selected, onSelect }: { models: ModelRow[]; selected: string; onSelect: (key: string) => void }) {
  const [sort, setSort] = useState<Key>('cost_per_1000');
  const rows = sortModels(models, sort);
  const ranked = models.filter((m) => m.kind === 'model');
  const best = Object.fromEntries(COLUMNS.map((c) => {
    const values = ranked.map((m) => value(m, c.key)).filter((v): v is number => v !== null);
    return [c.key, c.better === 'low' ? Math.min(...values) : Math.max(...values)];
  }));
  return (
    <>
      <label className="mb-3 flex items-center gap-2 text-[13px] text-muted sm:hidden">Сортировка
        <select className="field flex-1" value={sort} onChange={(e) => setSort(e.target.value as Key)}>
          {COLUMNS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
      </label>
      <div className="-mx-4 overflow-x-auto px-4 sm:-mx-6 sm:px-6">
        <table className="w-full min-w-[1980px] border-separate border-spacing-0 text-sm" aria-label="Сравнение всех моделей">
          <thead>
            <tr>
              <th className="th sticky left-0 z-10 w-60 border-b border-line bg-surface">Модель</th>
              {COLUMNS.map((c) => (
                <th key={c.key} scope="col" aria-sort={sort === c.key ? (c.better === 'low' ? 'ascending' : 'descending') : 'none'}
                  className="th border-b border-line text-right align-bottom">
                  <button type="button" title={c.hint} onClick={() => setSort(c.key)}
                    className={`rounded text-right transition-colors duration-200 hover:text-ink ${sort === c.key ? 'font-semibold text-ink underline decoration-tag decoration-[3px] underline-offset-4' : ''}`}>
                    {c.label}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <motion.tr layout="position" transition={{ duration: 0.25 }} key={m.key} className="group">
                <td className="sticky left-0 z-10 border-b border-line/60 bg-surface py-1.5 pr-3">
                  {m.kind === 'model' ? (
                    <span className="orbit block" data-on={selected === m.key}>
                      <button type="button" aria-pressed={selected === m.key} onPointerDown={ripple} onClick={() => onSelect(m.key)}
                        className="press block w-full rounded-md bg-surface px-3 py-2 text-left transition-transform duration-200 active:scale-[0.98]">
                        <b className="font-semibold">{m.name}</b>
                        <span className="block text-[13px] text-muted">{m.champion ? 'рабочая модель' : 'показать на графиках'}</span>
                      </button>
                    </span>
                  ) : (
                    <span className="block px-3.5 py-2"><span className="font-medium">{m.name}</span>
                      <span className="block text-[13px] text-muted">правило без обучения</span></span>
                  )}
                </td>
                {COLUMNS.map((c) => {
                  const v = value(m, c.key);
                  const top = m.kind === 'model' && v !== null && v === best[c.key];
                  return (
                    <td key={c.key} className={`td num border-b border-line/60 text-right transition-colors duration-200 group-hover:bg-sunken ${top ? 'font-bold text-leaf' : ''}`}>
                      {show(c, v)}
                      {c.key === 'cost_per_1000' && m.cost_delta !== null && (
                        <span className="block whitespace-nowrap text-[13px] font-normal text-muted">
                          {m.key === 'never' ? 'точка отсчёта' : `${m.cost_delta > 0 ? '+' : '−'}${percent(Math.abs(m.cost_delta), 1)}`}
                        </span>
                      )}
                    </td>
                  );
                })}
              </motion.tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
