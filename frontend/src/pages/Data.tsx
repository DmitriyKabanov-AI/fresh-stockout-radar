import { useEffect } from 'react';
import { useEda } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { Message, PageSkeleton, PageTitle } from '../components/ui';
import { SparkPanel } from '../features/monitoring/SparkPanel';

export default function Data() {
  const report = useReportData();
  const { data: eda, error } = useEda(report.run_id);
  useEffect(() => {
    if (eda && window.location.hash === '#spark') document.getElementById('spark')?.scrollIntoView?.();
  }, [eda]);
  if (error) return <Message title="Данные расчёта не загрузились">{error.message}</Message>;
  if (!eda) return <PageSkeleton />;
  return (
    <>
      <PageTitle level={2} title="Данные обучения и расчёт" />
      <div className="space-y-5">
        <SparkPanel eda={eda} report={report} />
      </div>
    </>
  );
}
