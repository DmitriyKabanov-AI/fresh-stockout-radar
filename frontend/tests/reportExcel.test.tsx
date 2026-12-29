import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import * as workbook from '../src/features/monitoring/reportExcel';
import { ModelTable } from '../src/features/monitoring/ModelTable';
import { SparkPanel } from '../src/features/monitoring/SparkPanel';
import { COLUMNS, comparisonRows } from '../src/features/monitoring/modelMetrics';
import type { Eda, Report } from '../src/api/types';
import raw from '../src/mocks/fixtures/report.json';
import analysis from '../src/mocks/fixtures/eda.json';

vi.mock('../src/api/client', () => ({ useLinks: () => ({ data: {} }) }));

function parts(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder(), files: Record<string,string> = {};
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const size = view.getUint32(offset+18,true);
    const nameLength = view.getUint16(offset+26,true), extraLength = view.getUint16(offset+28,true);
    const start = offset + 30 + nameLength + extraLength;
    const name = dec.decode(bytes.subarray(offset+30,offset+30+nameLength));
    files[name] = dec.decode(bytes.subarray(start,start+size));
    offset = start + size;
  }
  expect(view.getUint32(offset,true)).toBe(0x02014b50);
  return files;
}

it('создаёт настоящий XLSX с широкими колонками, TNR, границами, автофильтрами и закреплением', () => {
  const rows = [
    ['Название', 'Длинное описание стадии', ...Array.from({length: 60}, (_, i) => 'Метрика ' + i)],
    ['=1+1', 'A & B: ' + 'Длинная формула для проверки переноса слов '.repeat(5), 1.234567890123, -0.5, 0, null,
      ...Array.from({length: 56}, (_, i) => i + 0.1)],
    ['Другая строка', 'Текст', ...Array.from({length: 60}, () => 1e-10)],
  ];
  const files = parts(workbook.makeReportWorkbook(rows, {sheetName: 'Метрики моделей', freezeColumns: 1}));
  const sheet = files['xl/worksheets/sheet1.xml'];
  const styles = files['xl/styles.xml'];
  expect(Object.keys(files)).toHaveLength(6);
  expect(sheet).toContain('<autoFilter ref="A1:BJ3"/>');
  expect(sheet).toContain('xSplit="1" ySplit="1" topLeftCell="B2"');
  expect(sheet).toContain('<col min="2" max="2" width="72" customWidth="1"/>');
  expect(sheet).toMatch(/<row r="2" ht="([4-9][0-9]|[1-4][0-9]{2})" customHeight="1">/);
  expect(sheet).toContain('A &amp; B:');
  expect(sheet).toContain('>=1+1</t>');
  expect(sheet).not.toContain('<f>');
  expect(sheet).toContain('<v>1.234567890123</v>');
  expect(sheet).toContain('<v>-0.5</v>');
  expect(sheet).toContain('<v>0</v>');
  expect(sheet).toContain('<v>1e-10</v>');
  expect(sheet).toContain('<c r="F2" s="2"/>');
  expect(sheet).toContain('r="AA2"');
  expect(styles.match(/name val="Times New Roman"/g)).toHaveLength(2);
  expect(styles.match(/style="thin"/g)).toHaveLength(4);
  expect(styles).toContain('FF17634C');
  expect(styles).toContain('FFF0F6F3');
  expect(files['xl/workbook.xml']).toContain('name="Метрики моделей"');
});

it('выгружает все метрики независимо от компактности таблицы и сохраняет фильтр этапов', async () => {
  const user = userEvent.setup();
  const report = raw as unknown as Report;
  const spy = vi.spyOn(workbook, 'downloadReportExcel').mockImplementation(() => {});
  try {
    const {unmount} = render(<ModelTable report={report} selected={report.champion} onSelect={vi.fn()} />);
    await user.click(screen.getByRole('button', {name: 'Скачать все метрики в Excel'}));
    const [modelName, modelRows, modelOptions] = spy.mock.calls[0];
    expect(modelName).toBe('models-' + report.run_id);
    expect(modelRows[0]).toHaveLength(COLUMNS.length + 4);
    expect(modelRows).toHaveLength(comparisonRows(report).length + 1);
    expect(modelRows[1].slice(4).some(v => typeof v === 'number')).toBe(true);
    expect(modelOptions).toMatchObject({sheetName: 'Метрики моделей', freezeColumns: 1});
    unmount();
    const [base] = report.stages;
    render(<SparkPanel eda={analysis as unknown as Eda} report={{...report, stages:[
      {...base, stage:'Обучение XGBoost', kind:'ml', seconds:105.567},
      {...base, stage:'Spark ETL', kind:'spark', seconds:20},
    ]}} />);
    await user.click(within(screen.getByRole('group',{name:'Фильтр по типу этапа'})).getByRole('button',{name:/^ML/}));
    await user.click(screen.getByRole('button', {name: 'Скачать этапы расчёта в Excel'}));
    const [stageName, stageRows, stageOptions] = spy.mock.calls[1];
    expect(stageName).toBe('stages-' + report.run_id);
    expect(stageRows).toHaveLength(2);
    expect(stageRows[1]).toContain('Обучение XGBoost');
    expect(stageRows[1]).toContain(105.567);
    expect(stageRows[0]).toContain('RAM пик, байт');
    expect(stageOptions).toMatchObject({sheetName: 'Этапы расчёта', freezeColumns: 2});
  } finally { spy.mockRestore(); }
});

it('сохраняет заголовки и корректный диапазон при пустом фильтре', () => {
  const sheet = parts(workbook.makeReportWorkbook([['Этап','Время']],{sheetName:'Этапы'}))['xl/worksheets/sheet1.xml'];
  expect(sheet).toContain('<autoFilter ref="A1:B1"/>');
});
