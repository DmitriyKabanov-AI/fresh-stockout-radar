/** XLSX-экспорт отчётов ML/Spark: статические значения, оформление и фильтры без новых зависимостей. */
export type ReportCell = string | number | null | undefined;
export interface ReportWorkbookOptions {
  sheetName: string;
  freezeColumns?: number;
}

const encoder = new TextEncoder();
const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkgNs = 'http://schemas.openxmlformats.org/package/2006/relationships';
const esc = (s: string) => s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i;
  for (let j = 0; j < 8; j++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** ZIP STORE — стандартный контейнер XLSX. Имена частей ASCII, контрольная сумма CRC32. */
function zip(parts: Record<string, string>): Uint8Array<ArrayBuffer> {
  const local: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0, centralSize = 0;
  for (const [path, content] of Object.entries(parts)) {
    const name = encoder.encode(path), bytes = encoder.encode(content), crc = crc32(bytes);
    const header = new Uint8Array(30 + name.length);
    const h = new DataView(header.buffer);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true);
    h.setUint16(12, 0x21, true);
    h.setUint32(14, crc, true); h.setUint32(18, bytes.length, true); h.setUint32(22, bytes.length, true);
    h.setUint16(26, name.length, true); header.set(name, 30);
    const record = new Uint8Array(46 + name.length);
    const c = new DataView(record.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
    c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true); c.setUint32(20, bytes.length, true); c.setUint32(24, bytes.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true); record.set(name, 46);
    local.push(header, bytes); central.push(record);
    offset += header.length + bytes.length; centralSize += record.length;
  }
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, central.length, true); e.setUint16(10, central.length, true);
  e.setUint32(12, centralSize, true); e.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + end.length);
  let pos = 0;
  for (const chunk of [...local, ...central, end]) { out.set(chunk, pos); pos += chunk.length; }
  return out;
}

const border = ['left', 'right', 'top', 'bottom'].map(side =>
  `<${side} style="thin"><color rgb="FF9AB3AD"/></${side}>`).join('');
const fills = [
  '<fill><patternFill patternType="none"/></fill>',
  '<fill><patternFill patternType="gray125"/></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FF17634C"/><bgColor indexed="64"/></patternFill></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/><bgColor indexed="64"/></patternFill></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FFF0F6F3"/><bgColor indexed="64"/></patternFill></fill>',
];
const bodyXfs = [3, 4].flatMap(fillId => [0, 3, 164, 165].map((numFmtId, i) =>
  `<xf numFmtId="${numFmtId}" fontId="0" fillId="${fillId}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="${i===0 ? 'left' : 'right'}" vertical="center" wrapText="1"/></xf>`));
const styles = xmlHead + `<styleSheet xmlns="${ns}">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.0000"/><numFmt numFmtId="165" formatCode="0.0000E+00"/></numFmts>
<fonts count="2">
<font><sz val="11"/><color rgb="FF17352F"/><name val="Times New Roman"/><family val="1"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Times New Roman"/><family val="1"/></font>
</fonts>
<fills count="${fills.length}">${fills.join('')}</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${border}<diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${2+bodyXfs.length}">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
${bodyXfs.join('')}
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

// A..Z, AA..AZ, BA...: ML-таблица намного шире 26 столбцов.
function columnName(index: number) {
  let n = index + 1, out = '';
  while (n > 0) { n--; out = String.fromCharCode(65 + n % 26) + out; n = Math.floor(n / 26); }
  return out;
}

function numericStyle(v: number) {
  if (Number.isInteger(v)) return 1;
  return Math.abs(v) < 0.0001 && v !== 0 ? 3 : 2;
}

function displayText(v: ReportCell) {
  if (v == null || (typeof v === 'number' && !Number.isFinite(v))) return '';
  if (typeof v === 'string') return v;
  const style = numericStyle(v);
  if (style === 3) return v.toExponential(4);
  return v.toLocaleString('ru-RU', { minimumFractionDigits: style === 1 ? 0 : 4, maximumFractionDigits: style === 1 ? 0 : 4 });
}

// Консервативная оценка ширины Times New Roman в единицах ширины цифры Excel.
// Длинные формулы и описания переносятся; высота строки учитывает эти переносы.
function textWidth(s: string) {
  return Array.from(s).reduce((w, ch) => w + (/^[MWШЩЖЮФ@%]$/u.test(ch) ? 1.5 : /^[ilI.,:; !|]$/u.test(ch) ? 0.6 : 1.1), 0);
}

function lineCount(s: string, width: number) {
  const capacity = Math.max(4, width - 3);
  let lines = 0;
  for (const paragraph of s.split(/\r\n|\n|\r/)) {
    // Word wrap, with a fallback for tokens longer than the column.
    let used = 0, count = 1;
    for (const token of paragraph.split(/\s+/).filter(Boolean)) {
      let w = textWidth(token);
      if (used && used + 1 + w > capacity) { count++; used = 0; }
      if (w > capacity) {
        const extra = Math.ceil(w / capacity) - 1;
        count += extra; w -= extra * capacity;
      }
      used += (used ? 1 : 0) + w;
    }
    lines += count;
  }
  return Math.max(1, lines);
}

function columnWidths(rows: ReportCell[][], width: number) {
  return Array.from({ length: width }, (_, c) => {
    let longest = 0;
    for (let r = 0; r < rows.length; r++) {
      const content = displayText(rows[r][c]);
      const line = Math.max(0, ...content.split(/\r\n|\n|\r/).map(textWidth));
      longest = Math.max(longest, line + (r === 0 ? 8 : 4)); // запас на кнопку автофильтра
    }
    return Math.max(13, Math.min(72, Math.ceil(longest)));
  });
}

export function makeReportWorkbook(rows: ReportCell[][], options: ReportWorkbookOptions): Uint8Array<ArrayBuffer> {
  const count = rows[0]?.length ?? 0;
  if (!count) throw new Error('В выгрузке отсутствуют заголовки.');
  if (rows.some(row => row.length !== count)) throw new Error('Неодинаковое количество столбцов в отчёте.');
  const widths = columnWidths(rows, count);
  const end = columnName(count - 1) + rows.length;
  const frozen = Math.min(count - 1, Math.max(0, Math.trunc(options.freezeColumns ?? 1)));
  const topLeft = columnName(frozen) + '2';
  const pane = frozen ? 'bottomRight' : 'bottomLeft';
  const cell = (value: ReportCell, c: number, r: number) => {
    const n = typeof value === 'number' && Number.isFinite(value);
    const style = r === 0 ? 1 : 2 + ((r - 1) % 2) * 4 + (n ? numericStyle(value) : 0);
    const tag = `<c r="${columnName(c)}${r + 1}" s="${style}"`;
    if (value == null || value === '' || (typeof value === 'number' && !n)) return tag + '/>';
    if (n) return tag + `><v>${value}</v></c>`;
    // Inline strings cannot be interpreted as executable formulas by Excel.
    return tag + ` t="inlineStr"><is><t xml:space="preserve">${esc(String(value))}</t></is></c>`;
  };
  const sheetRows = rows.map((row, r) => {
    const lines = Math.max(1, ...row.map((v, c) => lineCount(displayText(v), widths[c] - (r === 0 ? 4 : 0))));
    const height = Math.min(409, Math.max(r === 0 ? 30 : 21, lines * 15 + 8));
    return `<row r="${r+1}" ht="${height}" customHeight="1">${row.map((v, c) => cell(v, c, r)).join('')}</row>`;
  }).join('');
  const sheet = xmlHead + `<worksheet xmlns="${ns}"><dimension ref="A1:${end}"/>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ${frozen ? 'xSplit="' + frozen + '" ' : ''}ySplit="1" topLeftCell="${topLeft}" activePane="${pane}" state="frozen"/><selection pane="${pane}" activeCell="${topLeft}" sqref="${topLeft}"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="21"/><cols>${widths.map((w, i) => `<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${end}"/></worksheet>`;
  const name = esc(options.sheetName.replace(/[\\/:?*\[\]]/g, ' ').slice(0, 31) || 'Отчёт');
  return zip({
    '[Content_Types].xml': xmlHead + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': xmlHead + `<Relationships xmlns="${pkgNs}"><Relationship Id="rId1" Type="${relNs}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': xmlHead + `<workbook xmlns="${ns}" xmlns:r="${relNs}"><bookViews><workbookView/></bookViews><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': xmlHead + `<Relationships xmlns="${pkgNs}"><Relationship Id="rId1" Type="${relNs}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${relNs}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': styles,
    'xl/worksheets/sheet1.xml': sheet,
  });
}

export function downloadReportExcel(name: string, rows: ReportCell[][], options: ReportWorkbookOptions) {
  const data = makeReportWorkbook(rows, options);
  const blob = new Blob([data.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name + '.xlsx';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
