/** Экспорт текущей выборки в настоящий XLSX (Office Open XML). Без новых зависимостей. */
type Cell = string | number | null | undefined;
export const riskHeaders = [
  'Дата', 'Город', 'Магазин', 'Товар', 'Факт часов дефицита', 'Риск',
  'Закончится около', 'Часов без товара', 'Потери спроса', 'Прогноз спроса',
];

/** Читаем существующую серверную выгрузку полностью, без пагинации и с её точностью. */
export function parseRiskCsv(source: string): Cell[][] {
  const csv = source.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  const finishCell = () => { row.push(cell); cell = ''; };
  const finishRow = () => { finishCell(); if (row.some(Boolean)) rows.push(row); row = []; };
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (char === '"') {
      if (quoted && csv[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && char === ';') finishCell();
    else if (!quoted && (char === '\r' || char === '\n')) {
      if (char === '\r' && csv[i + 1] === '\n') i++;
      finishRow();
    } else cell += char;
  }
  if (cell || row.length) finishRow();
  if (quoted || !rows.length || rows[0].length !== riskHeaders.length ||
      rows[0].some((v, i) => v !== riskHeaders[i]) ||
      rows.some(r => r.length !== riskHeaders.length)) {
    throw new Error('Сервер вернул некорректную выгрузку позиций.');
  }
  return rows.map((r, i) => i === 0 ? r : r.map((v, j) => {
    if (v === '') return null;
    if (j === 0 || j === 6) return v;
    const n = Number(v.replace(',', '.'));
    if (!Number.isFinite(n)) throw new Error('В выгрузке обнаружено некорректное число.');
    return n;
  }));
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

const styles = xmlHead + `<styleSheet xmlns="${ns}">
<numFmts count="4"><numFmt numFmtId="164" formatCode="0.0000"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="dd.mm.yyyy"/><numFmt numFmtId="167" formatCode="hh:mm"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF17634C"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left','right','top','bottom'].map(side=>`<${side} style="thin"><color rgb="FFD1DFD9"/></${side}>`).join('')}<diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>${[0,164,165,166,167].map(n=>`<xf numFmtId="${n}" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>`).join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

export function makeRiskWorkbook(rows: Cell[][]): Uint8Array<ArrayBuffer> {
  if (!rows.length) rows = [riskHeaders];
  const end = `J${rows.length}`;
  function cell(value: Cell, c: number, r: number) {
    const ref = String.fromCharCode(65 + c) + (r + 1);
    let style = r === 0 ? 1 : 2;
    let v = value;
    if (r > 0) {
      if (c === 0 && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        const serial = Date.parse(v + 'T00:00:00Z') / 86400000 + 25569;
        if (Number.isFinite(serial)) { v = serial; style = 5; }
      } else if (c === 6 && typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)) {
        const [h,m] = v.split(':').map(Number); v = (h * 60 + m) / 1440; style = 6;
      } else if (c === 5) style = 4;
      else if (c >= 7) style = 3;
    }
    const base = `<c r="${ref}" s="${style}"`;
    if (v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v))) return base + '/>';
    if (typeof v === 'number') return base + `><v>${v}</v></c>`;
    return base + ` t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }
  const sheet = xmlHead + `<worksheet xmlns="${ns}"><dimension ref="A1:${end}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="19"/><cols>${[15,12,12,12,24,13,23,23,20,20].map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((row,r)=>`<row r="${r+1}"${r===0?' ht="32" customHeight="1"':''}>${riskHeaders.map((_,c)=>cell(row[c],c,r)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A1:${end}"/></worksheet>`;
  return zip({
    '[Content_Types].xml': xmlHead + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': xmlHead + `<Relationships xmlns="${pkgNs}"><Relationship Id="rId1" Type="${relNs}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': xmlHead + `<workbook xmlns="${ns}" xmlns:r="${relNs}"><bookViews><workbookView/></bookViews><sheets><sheet name="Позиции" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': xmlHead + `<Relationships xmlns="${pkgNs}"><Relationship Id="rId1" Type="${relNs}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${relNs}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': styles,
    'xl/worksheets/sheet1.xml': sheet,
  });
}
export function downloadRiskExcel(name: string, rows: Cell[][]) {
  const data = makeRiskWorkbook(rows);
  const blob = new Blob([data.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const revoke = URL.revokeObjectURL.bind(URL);
  const link = document.createElement('a');
  link.href = url; link.download = name + '.xlsx';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => revoke(url), 5000);
}
