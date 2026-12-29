import { Timer } from 'lucide-react';
import type { ModelRow, Report } from '../../api/types';
import { duration, number, percent } from '../../lib/format';
import { distribution, families, familyOf, leaders, minimumCostModel } from './selection';
import { SplitStrip } from './SplitStrip';
import { SplitTimeline } from './DatasetCharts';
import { value } from './modelMetrics';

function Star() {
  return (
    <span
      className="winner"
      role="img"
      aria-label="Минимальная цена на тесте"
      title="Минимальная цена на тесте"
    >
      ★
    </span>
  );
}

export function ModelPicker({
  report,
  active,
  onSelect,
  validRows,
}: {
  report: Report;
  active: ModelRow;
  onSelect: (key: string) => void;
  validRows?: number;
}) {
  const family = familyOf(active);
  const best = leaders(report.models);
  const members = report.models.filter((m) => familyOf(m) === family);
  const counts = distribution(active.metrics);
  const rules = family === 'Baseline';
  return (
    <section className="report-glass model-picker" aria-label="Выбор модели и данные теста">
      <div className="min-w-0">
        <SplitStrip report={report} validRows={validRows} />
        <SplitTimeline report={report} />
      </div>
      <div className="choices">
        <div>
          <h2 className="caption">Семейство моделей</h2>
          <div className="switches family" role="group" aria-label="Семейство моделей">
            {families.map((f) => {
              const rows = report.models.filter((m) => familyOf(m) === f);
              if (!rows.length && f === 'Другие') return null;
              const first = minimumCostModel(rows) ?? rows[0];
              return (
                <button
                  type="button"
                  key={f}
                  aria-pressed={family === f}
                  disabled={!first}
                  title={first ? f : 'В этом расчёте нет моделей семейства «' + f + '»'}
                  onClick={() => first && family !== f && onSelect(first.key)}
                >
                  {f}
                  {rows.some((m) => best.has(m.key)) && <Star />}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <h2 className="caption">{rules ? 'Правила без обучения' : 'Модель и время обучения'}</h2>
          <div className="switches learner" role="group" aria-label="Модель и время обучения">
            {members.map((m) => (
              <button
                type="button"
                key={m.key}
                title={m.name}
                aria-pressed={m.key === active.key}
                onClick={() => onSelect(m.key)}
              >
                <span>
                  {m.key === 'history' ? 'Дефицит за 28 дней' : m.name}
                  {best.has(m.key) && <Star />}
                </span>
                {!rules && (
                  <small>
                    <Timer size={12} aria-hidden />
                    {duration(m.train_seconds)}
                  </small>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="model-result">
        <div
          aria-live="polite"
          className="pill-row num"
          title={
            active.name +
            ' · порог ' +
            percent(report.cost.threshold, 1) +
            '. Дефицит = TP + FP, наличие = TN + FN.'
          }
        >
          <b>{active.name}</b>
          <span className="pill">Cost / 1000 · {number(value(active, 'cost_per_1000'), 2)}</span>
          {counts ? (
            <>
              <span
                className="pill amber"
                title={'TP + FP = ' + number(counts.positive) + ' из ' + number(counts.total)}
              >
                Дефицит {percent(counts.perThousand / 1000, 1)} · {number(counts.perThousand)} на 1000
              </span>
              <span
                className="pill mint"
                title={'TN + FN = ' + number(counts.negative) + ' из ' + number(counts.total)}
              >
                В наличии {percent((1000 - counts.perThousand) / 1000, 1)} ·{' '}
                {number(1000 - counts.perThousand)} на 1000
              </span>
            </>
          ) : (
            <span>Нет прогнозов</span>
          )}
        </div>
        {best.size > 0 && (
          <span className="winner-key">
            <span className="winner" aria-hidden>
              ★
            </span>{' '}
            Минимальный Cost на тесте среди обученных моделей
          </span>
        )}
      </div>
    </section>
  );
}
