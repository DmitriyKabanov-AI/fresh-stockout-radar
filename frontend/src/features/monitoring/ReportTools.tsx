import { downloadReportExcel, type ReportWorkbookOptions } from './reportExcel';

type Cell = string | number | null | undefined;

// UTF-8 с BOM, десятичная запятая и точка с запятой для русской локали Excel.
export function makeCsv(rows: Cell[][]) {
  function cell(v: Cell) {
    if (v == null) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', ',') : '';
    const safe = /^\s*[=+@-]/.test(v) ? "'" + v : v;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  return '\uFEFF' + rows.map((row) => row.map(cell).join(';')).join('\r\n');
}

export function downloadCsv(name: string, rows: Cell[][]) {
  const blob = new Blob([makeCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name + '.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

export function CsvButton({ name, label, rows }: { name: string; label: string; rows: () => Cell[][] }) {
  return (
    <button
      type="button"
      className="report-tool"
      aria-label={label}
      title={label}
      onClick={() => downloadCsv(name, rows())}
    >
      <svg
        viewBox="0 0 20 20"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M10 2v10m-4-4 4 4 4-4M3 12v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
      </svg>
      CSV
    </button>
  );
}

export function ExcelButton({ name, label, rows, options }: {
  name: string; label: string; rows: () => Cell[][]; options: ReportWorkbookOptions;
}) {
  return (
    <button type="button" className="report-tool" aria-label={label} title={label}
      onClick={() => downloadReportExcel(name, rows(), options)}>
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 2v10m-4-4 4 4 4-4M3 12v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
      </svg>
      Excel
    </button>
  );
}

export function PanelIcon({ spark = false }: { spark?: boolean }) {
  return (
    <svg
      className="report-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {spark ? (
        <path d="M13.5 2 4 14h7l-.5 8L20 9h-7z" />
      ) : (
        <>
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="M3 9h18M3 14.5h18M10 9v11" />
        </>
      )}
    </svg>
  );
}
