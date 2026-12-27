import { reportDates } from '../lib/reportDates';
import { Boxes, CheckCheck, Clock3, Database, Store, Zap } from 'lucide-react';
import { useEffect } from 'react';
import { useEda } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { Facts, Message, PageSkeleton, PageTitle, Panel, Stats, buttonClass } from '../components/ui';
import {
  SeriesHistogram,
  SplitTimeline,
} from '../features/monitoring/DatasetCharts';
import { SparkPanel } from '../features/monitoring/SparkPanel';
import { SplitStrip } from '../features/monitoring/SplitStrip';
import { compact, formatFull, number, percent } from '../lib/format';

export default function Data() {
  const report = useReportData();
  const { data: eda, error } = useEda(report.run_id);
  useEffect(() => {
    if (eda && window.location.hash === '#spark') document.getElementById('spark')?.scrollIntoView?.();
  }, [eda]);
  if (error) return <Message title="Данные расчёта не загрузились">{error.message}</Message>;
  if (!eda) return <PageSkeleton />;
  const dates = reportDates(report);
  const s = eda.spark;
  const q = s.quality;
  const audit = q.split_audit;
  const { train, eval: ev } = q.splits;
  const cycle = report.target_window === 'cycle';
  return (
    <>
      <PageTitle level={2}
        title="Данные обучения и расчёт"
        action={
          <a href="#spark" className={buttonClass('primary')}>
            <Zap size={16} aria-hidden />
            Этапы Spark
          </a>
        }
      >
        {report.source === 'real' ? (
          <>
            <a
              className="text-leaf underline"
              href={'https://huggingface.co/datasets/' + s.dataset}
              target="_blank"
              rel="noreferrer"
            >
              FreshRetailNet-LT
            </a>{' '}
            · {s.revision && s.revision.slice(0, 8) + ' · '}CC BY 4.0
          </>
        ) : (
          'Синтетические данные'
        )}{' '}
        · Обучение и калибровка: {formatFull(dates.trainingStart)} — {formatFull(dates.cutoff)}
      </PageTitle>
      <div className="space-y-5">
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
        <Panel
          title="Выборки по времени"
          note={report.holdout?.refit
            ? `ML Test с ${formatFull(report.splits.test.start)} по ${formatFull(report.splits.test.end)}. Модель выбрана до начала теста.`
            : report.holdout ? "До даты отсечения: Train и Calibration в отношении 8:1 по календарю. Test — 30 полностью наблюдаемых дней. Калибровка включает независимый выбор модели." : "Доли рассчитаны по использованным строкам. На границах периодов исключены дни с ещё неизвестным результатом."}
        >
          <p className="text-xs text-muted mb-3">Весь исходный набор с {formatFull(s.date_min)} по {formatFull(s.date_max)}. Прогноз с {formatFull(dates.forecastStart)} по {formatFull(dates.forecastEnd)}.</p>
          <SplitStrip report={report} />
          <SplitTimeline report={report} />
        </Panel>
        <div className="grid gap-5 lg:grid-cols-2">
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
          <Panel
            title="Проверка исходных данных"
            note="Исходные train и eval проверяются отдельно. Выборки для моделей формируются по датам."
            action={<CheckCheck size={20} className="text-leaf" aria-hidden />}
          >
            <Facts
              className="grid-cols-2"
              items={[
                ['Бракованных строк', number(q.rows_invalid), 'исключены'],
                ['Повторов ключа', number(q.rows_duplicate), 'оставлена одна запись'],
                [
                  'train датасета',
                  train ? compact(train.rows) : '—',
                  train && formatFull(train.date_min) + ' – ' + formatFull(train.date_max),
                ],
                [
                  'eval датасета',
                  ev ? compact(ev.rows) : '—',
                  ev && formatFull(ev.date_min) + ' – ' + formatFull(ev.date_max),
                ],
                [
                  'Рядов, где eval не позже train',
                  number(audit.pairs_eval_not_after_train),
                  'из ' + number(audit.eval_pairs) + ' рядов в eval',
                ],
                [
                  'Даты train и eval',
                  audit.calendar_overlap ? 'Пересекаются' : 'Не пересекаются',
                  'по календарю целиком',
                ],
              ]}
            />
          </Panel>
        </div>
        <Panel
          title="Как определяется дефицит"
          action={<span className="pill mint">{cycle ? 'Полный цикл' : 'Контрольный интервал'}</span>}
        >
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
        </Panel>
        <SparkPanel eda={eda} report={report} />
      </div>
    </>
  );
}
