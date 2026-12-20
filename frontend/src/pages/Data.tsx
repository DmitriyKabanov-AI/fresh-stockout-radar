import { useEda } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { Facts, Message, PageSkeleton, PageTitle, Panel } from '../components/ui';
import { HourCurve, MonthlyChart, SeriesHistogram, SplitTimeline } from '../features/monitoring/DatasetCharts';
import { SparkPanel } from '../features/monitoring/SparkPanel';
import { compact, formatFull, number, percent } from '../lib/format';

export default function Data() {
  const report = useReportData();
  const { data: eda, error } = useEda(report.run_id);
  if (error) return <Message title="Данные расчёта не загрузились">{error.message}</Message>;
  if (!eda) return <PageSkeleton />;
  const s = eda.spark;
  const q = s.quality;
  const audit = q.split_audit;
  const { train, eval: ev } = q.splits;
  return (
    <>
      <PageTitle title="Данные и расчёт">
        {report.source === 'real'
          ? <>Набор <a className="text-leaf underline" href={`https://huggingface.co/datasets/${s.dataset}`} target="_blank" rel="noreferrer">FreshRetailNet-LT</a>, ревизия {s.revision?.slice(0, 8)}, лицензия CC BY 4.0. </>
          : 'Синтетические данные в схеме FreshRetailNet-LT. '}
        История с {formatFull(s.date_min)} по {formatFull(s.date_max)}.{' '}
        <a href="#spark" className="whitespace-nowrap font-medium text-leaf hover:underline">Этапы Spark ↓</a>
      </PageTitle>
      <div className="space-y-6">
        <Panel>
          <Facts className="grid-cols-2 sm:grid-cols-3 lg:grid-cols-6" items={[
            ['Дневных строк', compact(q.rows_valid)], ['Почасовых наблюдений', compact(s.hourly_rows)], ['Рядов «магазин и товар»', number(q.series.pairs)],
            ['Магазинов', number(s.stores)], ['Товаров', number(s.products)], ['Городов', number(s.cities)],
          ]} />
        </Panel>
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel title="Как пустеет полка" note="Доля пустых полок в каждый час после поставки в 06:00."><HourCurve eda={eda} /></Panel>
          <Panel title="Дефицит по месяцам" note="Доля дней, когда товар заканчивался в часы торговли."><MonthlyChart eda={eda} /></Panel>
          <Panel title="Длина рядов, дней" note={`Медиана ${number(q.series.median)}, среднее ${number(q.series.mean, 1)}, от ${number(q.series.min)} до ${number(q.series.max)}. С пропусками дат: ${number(q.series.with_gaps)}.`}><SeriesHistogram eda={eda} /></Panel>
          <Panel title="Проверка исходных данных" note="Готовое деление train и eval только проверяется. Модель делит данные сама, по датам.">
            <Facts className="grid-cols-2" items={[
              ['Бракованных строк', number(q.rows_invalid), 'исключены'], ['Повторов ключа', number(q.rows_duplicate), 'оставлена одна запись'],
              ['train датасета', compact(train?.rows ?? 0), train && `${formatFull(train.date_min)} – ${formatFull(train.date_max)}`],
              ['eval датасета', compact(ev?.rows ?? 0), ev && `${formatFull(ev.date_min)} – ${formatFull(ev.date_max)}`],
              ['Рядов, где eval не позже train', number(audit.pairs_eval_not_after_train), `из ${number(audit.eval_pairs)} рядов в eval`],
              ['Даты train и eval', audit.calendar_overlap ? 'пересекаются' : 'не пересекаются', 'по календарю целиком'],
            ]} />
          </Panel>
        </div>
        <Panel title="Проверка по времени" note="Между блоками пропущены дни, чьи метки ещё не были бы известны. Случайного разбиения нет."><SplitTimeline report={report} /></Panel>
        <Panel title="Что такое дефицит в прогнозе">
          <div className="max-w-[70ch] space-y-2">
            <p>{report.target_window === 'cycle'
              ? 'Прогноз делается в конце дня t. Метка равна 1, если товар хотя бы час отсутствовал с 06:00 дня t+1 до 06:00 дня t+2, то есть до следующей поставки.'
              : 'Прогноз делается в конце дня t. Метка равна 1, если товар хотя бы час отсутствовал с 06:00 до 22:00 дня t+1.'}</p>
            <p>Если соседний день в ряду пропущен, метки нет, и строка в обучение не попадает.</p>
            <p className="num text-muted">Дефицит до следующей поставки: {percent(s.prevalence.cycle, 1)} дней. Только в часы торговли: {percent(s.prevalence.open, 1)}.</p>
          </div>
        </Panel>
        <SparkPanel eda={eda} report={report} />
      </div>
    </>
  );
}
