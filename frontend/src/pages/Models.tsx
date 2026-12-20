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
  const [selected, setSelected] = useState(report.champion);
  const { test } = report.splits;
  const { onset, duration, demand } = report;
  const champion = report.models.find((m) => m.champion)!;
  return (
    <>
      <PageTitle title="Качество моделей">
        Все числа посчитаны на тесте: {formatFull(test.start)} – {formatFull(test.end)}, {number(test.rows)} прогнозов. Рабочая модель
        выбрана на более раннем периоде, тест в выборе не участвовал.
      </PageTitle>
      <div className="space-y-6">
        <Panel title="Сравнение всех моделей"
          note={`Пропуск дефицита стоит ${number(report.cost.fn)}, ложная тревога — ${number(report.cost.fp)}. Порог предупреждения ${percent(report.cost.threshold, 1)}. Зелёным отмечено лучшее значение среди моделей.`}>
          <ModelTable models={report.models} selected={selected} onSelect={setSelected} />
        </Panel>
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel title="Ранжирование и калибровка" note="Модель для графика выбирается в таблице выше."><Curves models={report.models} selected={selected} /></Panel>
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
