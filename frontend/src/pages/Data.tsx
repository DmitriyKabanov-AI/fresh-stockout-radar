import { Boxes, ChartSpline, CheckCheck, Clock3, Database, Store, Zap } from 'lucide-react';
import { useEffect } from 'react';
import { useEda } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { Facts, Message, PageSkeleton, PageTitle, Panel, Stats, buttonClass } from '../components/ui';
import {
  HourCurve,
  MonthlyChart,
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
  const s = eda.spark;
  const q = s.quality;
  const audit = q.split_audit;
  const { train, eval: ev } = q.splits;
  const cycle = report.target_window === 'cycle';
  return (
    <>
      <PageTitle
        title="Данные и расчёт"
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
        · {formatFull(s.date_min)} – {formatFull(s.date_max)}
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
          note="Доли рассчитаны по использованным строкам. На границах периодов исключены дни с ещё неизвестным результатом."
        >
          <SplitStrip report={report} />
          <SplitTimeline report={report} />
        </Panel>
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel
            title="Наличие в течение суток"
            note="Доля пустых полок по часам от поставки в 06:00."
            action={<ChartSpline size={20} className="text-leaf" aria-hidden />}
          >
            <HourCurve eda={eda} />
          </Panel>
          <Panel
            title="Дефицит по месяцам"
            note="Доля дней, когда товар заканчивался в часы торговли."
            action={<span className="pill amber">06:00–22:00</span>}
          >
            <MonthlyChart eda={eda} />
          </Panel>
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
          action={<span className="pill mint">{cycle ? 'Полный цикл' : 'Часы торговли'}</span>}
        >
          <div className="grid gap-5 md:grid-cols-2">
            <p className="text-sm text-muted">
              В конце дня модель оценивает риск того, что товар будет отсутствовать хотя бы час
              {cycle
                ? ' с 06:00 следующего дня до поставки в 06:00 через сутки.'
                : ' с 06:00 до 22:00 следующего дня.'}{' '}
              Если в ряду нет нужного дня, строка пропускается при обучении.
            </p>
            <Facts
              className="grid-cols-2"
              items={[
                ['Дни с дефицитом за цикл', percent(s.prevalence.cycle, 1)],
                ['В часы торговли', percent(s.prevalence.open, 1)],
              ]}
            />
          </div>
        </Panel>
        <SparkPanel eda={eda} report={report} />
      </div>
    </>
  );
}
