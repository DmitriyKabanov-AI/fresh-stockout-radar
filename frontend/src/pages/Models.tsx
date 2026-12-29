
import Data from './Data';
import { HoldoutPanel } from '../features/monitoring/HoldoutPanel';
import { useState } from 'react';
import { Boxes, Clock3, Database, Store } from 'lucide-react';
import { useEda } from '../api/client';
import { activeModel, type ModelChoice } from '../features/monitoring/selection';
import { ModelPicker } from '../features/monitoring/ModelPicker';
import { useReportData } from '../app/ReportContext';
import { Facts, PageTitle, Panel, Stats } from '../components/ui';
import { CostTuner } from '../features/monitoring/CostTuner';
import { Curves } from '../features/monitoring/Curves';
import { ForecastQuality, ModelDiagnostics } from '../features/monitoring/DiagnosticCharts';
import { ModelTable } from '../features/monitoring/ModelTable';
import { ImportanceChart, TrendChart } from '../features/monitoring/Monitoring';
import { SeriesHistogram } from '../features/monitoring/DatasetCharts';
import { compact, formatFull, number, percent } from '../lib/format';

export default function Models() {
  const report = useReportData();
  const { data: eda } = useEda(report.run_id);
  const s = eda?.spark;
  const q = s?.quality;
  const cycle = report.target_window === 'cycle';
  const [choice, setChoice] = useState<ModelChoice>();
  const champion = report.models.find((m) => m.key === report.champion) ?? report.models[0];
  const active = activeModel(report, choice);
  const select = (key: string) => setChoice({ runId: report.run_id, key });
  const selected = active.key;
  const { test } = report.splits;
  const { onset, duration, demand } = report;
  return (
    <>
      <PageTitle
        title="Данные по моделям"
        action={
          <span className="pill mint" title="Минимальная цена ошибок на независимой части калибровки">
            В работе · {champion.name}
          </span>
        }
      >
        {report.holdout?.refit ? 'ML Test' : 'Тест'} с {formatFull(test.start)} по {formatFull(test.end)} · {number(test.rows)} прогнозов · порог{' '}
        {percent(report.cost.threshold, 1)}
      </PageTitle>
      <div className="space-y-5">
        <ModelPicker
          report={report}
          active={active}
          onSelect={select}
          validRows={eda?.spark.quality.rows_valid}
        />
        <ModelTable report={report} selected={selected} onSelect={select} />
        {report.holdout && <HoldoutPanel key={report.run_id} holdout={report.holdout} models={report.models} championKey={report.holdout.refit?.champion ?? report.champion}/>}
        {s && q && (
          <Stats
            items={[
              [
                'Дневных строк',
                compact(q.rows_valid),
                q.rows_raw ? percent(q.rows_valid / q.rows_raw, 2) + ' прошли проверку' : 'Нет исходных строк',
                Database,
                'mint',
              ],
              ['Почасовых строк', compact(s.hourly_rows), 'После разворота по часам', Clock3, 'sky'],
              ['Магазинов', number(s.stores), 'Городов · ' + number(s.cities), Store, 'purple'],
              [
                'Товаров',
                number(s.products),
                'Пар «магазин и товар» · ' + number(q.series.pairs),
                Boxes,
                'amber',
              ],
            ]}
          />
        )}
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel
            title={active.curves ? 'Ранжирование и калибровка' : 'Матрица ошибок'}
            note={active.curves ? 'На графике выделена модель ' + active.name : active.name}
          >
            {active.curves ? (
              <Curves models={report.models} selected={selected} />
            ) : (
              <>
                <Facts
                  className="grid-cols-2"
                  items={[
                    ['Найдено дефицитов · TP', number(active.metrics.tp)],
                    ['Ложных тревог · FP', number(active.metrics.fp)],
                    ['Пропусков · FN', number(active.metrics.fn)],
                    ['Верно предсказано наличие · TN', number(active.metrics.tn)],
                  ]}
                />
                <p className="mt-4 text-sm text-muted">
                  Для этой строки в отчёте нет кривых. Выбери обученную модель для сравнения ROC,
                  Precision–Recall и калибровки.
                </p>
              </>
            )}
          </Panel>
          <ModelDiagnostics report={report} model={active} />
          <ForecastQuality report={report} model={active} />
          <Panel title="Цена ошибки и порог" note={'Рабочая модель · ' + champion.name}>
            <CostTuner report={report} />
          </Panel>
          {!report.holdout && <Panel title="Прогноз и факт по дням" note={champion.name + ' · доля позиций с дефицитом на тесте'}>
            <TrendChart report={report} />
          </Panel>}
        </div>
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel
            title="Что влияет на прогноз"
            note={champion.name + ' · средний вклад признака в логит риска'}
          >
            <ImportanceChart report={report} />
          </Panel>
          {eda && q && (
            <Panel
              title="Длина рядов в днях"
              note={'От ' + number(q.series.min) + ' до ' + number(q.series.max) + ' дней'}
            >
              <SeriesHistogram eda={eda} />
              <Facts
                className="grid-cols-3"
                items={[
                  ['Медиана', number(q.series.median)],
                  ['Среднее', number(q.series.mean, 1)],
                  ['С пропусками', number(q.series.with_gaps)],
                ]}
              />
            </Panel>
          )}
        </div>
        <Panel title="Час начала и длительность дефицита" note="Насколько модель точнее простого правила."
          action={<span className="pill mint">{cycle ? 'Полный цикл' : 'Контрольный интервал'}</span>}>
          <Facts
            className="grid-cols-2 lg:grid-cols-5"
            items={[
              [
                'Ошибка часа начала',
                `${number(onset.model.mae, 2)} ч`,
                `всегда ${onset.baseline.label}: ${number(onset.baseline.mae, 2)} ч`,
              ],
              [
                'Попадание в ±1 час',
                percent(onset.model.within_1h, 1),
                `всегда ${onset.baseline.label}: ${percent(onset.baseline.within_1h, 1)}`,
              ],
              [
                'Ошибка длительности',
                `${number(duration.model.mae, 2)} ч`,
                `среднее за 7 дней: ${number(duration.baseline.mae, 2)} ч`,
              ],
              ['Смещение длительности', `${number(duration.model.bias, 2)} ч`, 'прогноз минус факт'],
              ['Ошибка спроса, WAPE', percent(demand.wape), 'по часам, когда товар был в наличии'],
            ]}
          />
          {s && (
            <div className="mt-4 border-t border-line pt-4">
              <h3 className="mb-3 text-sm font-semibold text-ink">Как определяется дефицит</h3>
              <div className="grid gap-5 md:grid-cols-2">
                <p className="text-sm text-muted">
                  На дату отсечения модель оценивает риск того, что товар будет отсутствовать хотя бы час
                  {cycle
                    ? ' с 00:00 до 23:59 прогнозируемого календарного дня (24 часа).'
                    : ' с 06:00 до 22:00 прогнозируемого дня.'}{' '}
                  Если в ряду нет нужного дня, строка пропускается при обучении.
                </p>
                <Facts
                  className="grid-cols-2"
                  items={[
                    ['Дни с дефицитом за цикл', percent(s.prevalence.cycle, 1)],
                    ['Интервал 06:00–22:00', percent(s.prevalence.open, 1)],
                  ]}
                />
              </div>
            </div>
          )}
        </Panel>
        <section id="training-data" className="pt-2"><Data /></section>
      </div>
    </>
  );
}

