import { useState } from 'react';
import { useReportData } from '../app/ReportContext';
import { Facts, PageTitle, Panel } from '../components/ui';
import { CostTuner } from '../features/monitoring/CostTuner';
import { Curves } from '../features/monitoring/Curves';
import { ModelTable } from '../features/monitoring/ModelTable';
import { BacktestTable, DriftTable, ImportanceChart, SegmentTable, TrendChart } from '../features/monitoring/Monitoring';
import { formatFull, number, percent } from '../lib/format';

export default function Models() {
  const report = useReportData();
  const [choice, setChoice] = useState({ run: report.run_id, key: report.champion });
  const selected = choice.run === report.run_id ? choice.key : report.champion;
  const active = report.models.find(m => m.key === selected)!;
  const { test } = report.splits;
  const { onset, duration, demand } = report;
  const champion = report.models.find((m) => m.champion)!;
  return (
    <>
      <PageTitle title="Качество моделей">
        Тест с {formatFull(test.start)} по {formatFull(test.end)} · {number(test.rows)} прогнозов
      </PageTitle>
      <div className="space-y-5">
        <ModelTable report={report} selected={selected} onSelect={key => setChoice({ run: report.run_id, key })} />
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel title={active.curves ? 'Ранжирование и калибровка' : 'Матрица ошибок'}
            note={active.curves ? 'Выбранная строка выделена на графике.' : active.name}>
            {active.curves ? <Curves models={report.models} selected={selected} /> : <>
              <Facts className="grid-cols-2" items={[
                ['Найдено дефицитов · TP', number(active.metrics.tp)], ['Ложных тревог · FP', number(active.metrics.fp)],
                ['Пропусков · FN', number(active.metrics.fn)], ['Верно предсказано наличие · TN', number(active.metrics.tn)],
              ]} />
              <p className="mt-4 text-sm text-muted">Для этой строки в отчёте нет кривых. Выбери обученную модель для сравнения ROC, Precision–Recall и калибровки.</p>
            </>}
          </Panel>
          <Panel title="Цена ошибки и порог" note={`Рабочая модель: ${champion.name}.`}><CostTuner report={report} /></Panel>
          <Panel title="Прогноз и факт по дням" note="Доля позиций с дефицитом, тестовый период."><TrendChart report={report} /></Panel>
          <Panel title="Что влияет на прогноз" note="Средний вклад признака в логит риска."><ImportanceChart report={report} /></Panel>
        </div>
        <Panel title="Час начала и длительность дефицита" note="Насколько модель точнее простого правила.">
          <Facts className="grid-cols-2 lg:grid-cols-5" items={[
            ['Ошибка часа начала', `${number(onset.model.mae, 2)} ч`, `всегда ${onset.baseline.label}: ${number(onset.baseline.mae, 2)} ч`],
            ['Попадание в ±1 час', percent(onset.model.within_1h, 1), `всегда ${onset.baseline.label}: ${percent(onset.baseline.within_1h, 1)}`],
            ['Ошибка длительности', `${number(duration.model.mae, 2)} ч`, `среднее за 7 дней: ${number(duration.baseline.mae, 2)} ч`],
            ['Смещение длительности', `${number(duration.model.bias, 2)} ч`, 'прогноз минус факт'],
            ['Ошибка спроса, WAPE', percent(demand.wape), 'по часам, когда товар был в наличии'],
          ]} />
        </Panel>
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel title="Скользящая проверка" note="Рабочая модель заново обучена перед каждым окном. Без калибровки."><BacktestTable report={report} /></Panel>
          <Panel title="Сдвиг данных" note="PSI относительно обучения: до 0,1 стабильно, от 0,25 пора переобучать."><DriftTable report={report} /></Panel>
        </div>
        <Panel title="Качество по городам" note="Сначала города с самой высокой ценой ошибок."><SegmentTable report={report} /></Panel>
      </div>
    </>
  );
}
