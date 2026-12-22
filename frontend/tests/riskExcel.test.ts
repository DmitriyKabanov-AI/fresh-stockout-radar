import { expect, it } from 'vitest';
import { makeRiskWorkbook, parseRiskCsv, riskHeaders } from '../src/features/risks/riskExcel';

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

it('xlsx содержит форматированные числовые ячейки, фильтр, закреплённую шапку и границы', () => {
  const rows = parseRiskCsv('\ufeff'+riskHeaders.join(';')+'\r\n2025-06-20;1;2;3;;0,4310;12:00;2,5000;1,2345;5,0000\r\n');
  expect(rows[1]).toEqual(['2025-06-20',1,2,3,null,.431,'12:00',2.5,1.2345,5]);
  const files = parts(makeRiskWorkbook(rows));
  expect(Object.keys(files)).toHaveLength(6);
  const sheet = files['xl/worksheets/sheet1.xml'];
  expect(sheet).toContain('<autoFilter ref="A1:J2"/>');
  expect(sheet).toContain('state="frozen"');
  expect(sheet).toContain('<c r="F2" s="4"><v>0.431</v></c>');
  expect(sheet).toContain('<c r="E2" s="2"/>');
  expect(sheet).toContain('<c r="G2" s="6"><v>0.5</v></c>');
  expect(files['xl/styles.xml']).toContain('style="thin"');
  expect(files['xl/styles.xml']).toContain('formatCode="0.0%"');
});
it('пустая выгрузка сохраняет таблицу с заголовками, ошибки CSV не маскируются', () => {
  const empty = parts(makeRiskWorkbook(parseRiskCsv(riskHeaders.join(';')+'\r\n')));
  expect(empty['xl/worksheets/sheet1.xml']).toContain('<autoFilter ref="A1:J1"/>');
  expect(()=>parseRiskCsv('Ошибка сервера')).toThrow();
});
