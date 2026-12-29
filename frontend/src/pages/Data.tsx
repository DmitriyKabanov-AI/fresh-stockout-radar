import { reportDates } from '../lib/reportDates';
import { Zap } from 'lucide-react';
import { useEffect } from 'react';
import { useEda } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { Facts, Message, PageSkeleton, PageTitle, Panel, buttonClass } from '../components/ui';
import { SparkPanel } from '../features/monitoring/SparkPanel';
import { formatFull, percent } from '../lib/format';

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
