import { createContext, useContext } from 'react';
import type { Report } from '../api/types';

export const ReportContext = createContext<Report | null>(null);

/** Страницы открываются только при готовом отчёте, поэтому null здесь — ошибка кода. */
export function useReportData(): Report {
  const report = useContext(ReportContext);
  if (!report) throw new Error('ReportContext пуст');
  return report;
}
