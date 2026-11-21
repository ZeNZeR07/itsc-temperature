import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { zonedParts } from '../../core/time.js';
import { typeTitle, stateLabel } from '../../../../shared/incidentText.js';
import { coverageMinPctOf, coveragePctText, enoughCoverage } from '../../../../shared/coverage.js';

const require = createRequire(import.meta.url);
const pdfmake = require('pdfmake');

const FONT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../assets/fonts');
pdfmake.setFonts({
  Sarabun: {
    normal: path.join(FONT_DIR, 'Sarabun-Regular.ttf'),
    bold: path.join(FONT_DIR, 'Sarabun-Bold.ttf'),
    italics: path.join(FONT_DIR, 'Sarabun-Regular.ttf'),
    bolditalics: path.join(FONT_DIR, 'Sarabun-Bold.ttf'),
  },
});

const pad = (n) => String(n).padStart(2, '0');
// Buddhist-era date, e.g. 01/10/2569
const thDate = (ms, tz) => { const p = zonedParts(ms, tz); return `${pad(p.day)}/${pad(p.month)}/${p.year + 543}`; };
const thDateTime = (ms, tz) => { const p = zonedParts(ms, tz); return `${thDate(ms, tz)} ${pad(p.hour)}:${pad(p.minute)}`; };
const num = (v) => (v == null ? '-' : Number(v).toFixed(1));
const isoToTh = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${Number(y) + 543}`; };


function table(headers, rows, widths) {
  const head = headers.map((h) => ({ text: h, bold: true, fillColor: '#eeeeee' }));
  const body = rows.length ? rows : [[{ text: 'ไม่มีข้อมูล', colSpan: headers.length, alignment: 'center' }, ...Array(headers.length - 1).fill({})]];
  return { table: { headerRows: 1, widths, body: [head, ...body] }, layout: 'lightHorizontalLines', margin: [0, 4, 0, 12] };
}

const pctText = (v) => (v == null ? '-' : `${num(v)}%`);
// "% ในเกณฑ์" cell: with enough data the figure; otherwise "ข้อมูลไม่พอ" as the main text and the figure small beside it.
// The coverage itself has its own column right next to it, so it is not repeated here.
function inRangeCell(s, minPct) {
  if (s.closed) return { text: 'ศูนย์ปิดตลอดช่วง', color: '#555555' }; // no open minute in the range: nothing was expected
  if (enoughCoverage(s.coveragePct, minPct) && s.inRangePct != null) return pctText(s.inRangePct);
  const note = s.inRangePct == null ? [] : [{ text: `  ในเกณฑ์ ${pctText(s.inRangePct)}`, fontSize: 8, color: '#666666' }];
  return { text: [{ text: 'ข้อมูลไม่พอ', bold: true }, ...note] };
}

export async function buildSummaryPdf({ room, from, to, tempMin, tempMax, perSensor, daily, incidents, generatedBy, timezone, coverageMinPct, now = Date.now() }) {
  const minPct = coverageMinPctOf(coverageMinPct);
  const anyLow = perSensor.some((s) => !s.closed && !enoughCoverage(s.coveragePct, minPct));
  const docDefinition = {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    defaultStyle: { font: 'Sarabun', fontSize: 10 },
    content: [
      { text: `รายงานอุณหภูมิ ${room.name}`, fontSize: 18, bold: true },
      { text: `ช่วงวันที่ ${thDate(from, timezone)} - ${thDate(to, timezone)}` },
      { text: `เกณฑ์อุณหภูมิ ${tempMin} - ${tempMax} °C` },
      { text: `ผู้ออกรายงาน ${generatedBy}  ออกเมื่อ ${thDateTime(now, timezone)}`, margin: [0, 0, 0, 10] },

      { text: 'สรุปต่อเซนเซอร์', fontSize: 13, bold: true },
      table(['เซนเซอร์', 'เฉลี่ย (°C)', 'ต่ำสุด (°C)', 'สูงสุด (°C)', '% ในเกณฑ์', 'ความครบถ้วนของข้อมูล'],
        perSensor.map((s) => [s.name, num(s.avg), num(s.min), num(s.max), inRangeCell(s, minPct), s.closed ? '-' : coveragePctText(s.coveragePct)]),
        ['*', 'auto', 'auto', 'auto', 'auto', 'auto']),
      ...(anyLow ? [{ text: `ข้อมูลไม่พอ = ได้รับข้อมูลน้อยกว่า ${minPct}% ของช่วงรายงาน ตัวเลข % ในเกณฑ์จึงไม่ใช่ตัวแทนของทั้งช่วง`, fontSize: 9, color: '#555555', margin: [0, -8, 0, 12] }] : []),

      { text: 'รายวัน', fontSize: 13, bold: true },
      table(['วันที่', 'เซนเซอร์', 'เฉลี่ย', 'ต่ำสุด', 'สูงสุด'],
        daily.map((d) => [isoToTh(d.date), d.name, num(d.avg), num(d.min), num(d.max)]),
        ['auto', '*', 'auto', 'auto', 'auto']),

      { text: 'เหตุการณ์ในช่วงนี้', fontSize: 13, bold: true },
      table(['#', 'ประเภท', 'เป้าหมาย', 'สถานะ', 'เกิดเมื่อ', 'ปิดเมื่อ'],
        incidents.map((i) => [String(i.id), typeTitle(i.type, i.detail), i.target ?? '-', stateLabel(i.state),
          thDateTime(i.opened_at, timezone), i.closed_at ? thDateTime(i.closed_at, timezone) : '-']),
        ['auto', 'auto', '*', 'auto', 'auto', 'auto']),
    ],
    footer: (page, pages) => ({ text: `หน้า ${page}/${pages}`, alignment: 'center', fontSize: 9, margin: [0, 10, 0, 0] }),
  };
  return pdfmake.createPdf(docDefinition).getBuffer();
}
