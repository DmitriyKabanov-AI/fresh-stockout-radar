import Data from './Data';
import { HoldoutPanel } from '../features/monitoring/HoldoutPanel';
import { useState } from 'react';
import { useEda } from '../api/client';
import { activeModel, type ModelChoice } from '../features/monitoring/selection';
import { ModelPicker } from '../features/monitoring/ModelPicker';
import { useReportData } from '../app/ReportContext';
import { Facts, PageTitle, Panel } from '../components/ui';
import { CostTuner } from '../features/monitoring/CostTuner';
import { Curves } from '../features/monitoring/Curves';
import { ModelTable } from '../features/monitoring/ModelTable';
import {
  BacktestTable,
  DriftTable,
  ImportanceChart,
  SegmentTable,
  TrendChart,
} from '../features/monitoring/Monitoring';
import { formatFull, number, percent } from '../lib/format';

export default function Models() {
  const report = useReportData();
  const { data: eda } = useEda(report.run_id);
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
          <Panel title="Цена ошибки и порог" note={'Рабочая модель · ' + champion.name}>
            <CostTuner report={report} />
          </Panel>
          {!report.holdout && <Panel title="Прогноз и факт по дням" note={champion.name + ' · доля позиций с дефицитом на тесте'}>
            <TrendChart report={report} />
          </Panel>}
          <Panel
            title="Что влияет на прогноз"
            note={champion.name + ' · средний вклад признака в логит риска'}
          >
            <ImportanceChart report={report} />
          </Panel>
        </div>
        <Panel title="Час начала и длительность дефицита" note="Насколько модель точнее простого правила.">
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
        </Panel>
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel
            title="Скользящая проверка"
            note="Рабочая модель заново обучена перед каждым окном. Без калибровки."
          >
            <BacktestTable report={report} />
          </Panel>
          <Panel
            title="Сдвиг данных"
            note="PSI относительно обучения: до 0,1 стабильно, от 0,25 пора переобучать."
          >
            <DriftTable report={report} />
          </Panel>
        </div>
        <Panel title="Качество по городам" note="Сначала города с самой высокой ценой ошибок.">
          <SegmentTable report={report} />
        </Panel>
        {report.holdout ? <Panel title="Расчёт горизонтов 1–30 дней" note="Единая ML-модель с признаком горизонта">
          <p className="text-sm text-muted">
            {report.holdout.refit && <>Для ML Test снимок обновляется каждые 30 дней. После оценки {champion.name} заново обучена
              на истории по {formatFull(report.holdout.refit.train.end)} и откалибрована по {formatFull(report.holdout.origin)}. </>}
            Все 30 дней прогноза рассчитаны по одному снимку на {formatFull(report.holdout.origin)}.
            Учитываются только пары «магазин и товар» из этого снимка.
            Факт показывает часы отсутствия товара. Данных об остатках в штуках в наборе нет.
          </p>
        </Panel> : <Panel title="Расчёт горизонтов 1–30 дней" note="Метрики классификации выше относятся только к исходной модели следующего цикла.">
          <div className="grid gap-4 md:grid-cols-2 text-sm text-muted">
            <div><b className="text-ink">Первый день</b><p>p₁ — сохранённая калиброванная вероятность рабочей модели.</p></div>
            <div><b className="text-ink">Следующие дни</b><p>Частота по дням недели за 56 завершённых дней. Сглаживание к средней частоте пары с весом 4 наблюдения. Требуется минимум 7 наблюдений.</p></div>
            <div><b className="text-ink">Формула</b><p className="num">q = (k + 4 · μ) / (n + 4)</p><p className="num">p(h) = p₁ / h + (1 − 1/h) · q</p><p>n — наблюдения этого дня недели, k — случаи дефицита, μ — средняя частота пары, h — номер дня.</p></div>
            <div><b className="text-ink">Проверка качества</b><p>Сценарий использует только метки, известные на дату отчёта. Отдельные метрики качества на горизонтах 7 и 30 дней отсутствуют. Прогнозы не учитывают новые акции или поставки.</p></div>
          </div>
        </Panel>}
        <section id="training-data" className="pt-2"><Data /></section>
      </div>
    </>
  );
}
