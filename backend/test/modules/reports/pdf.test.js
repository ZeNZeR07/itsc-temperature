import { test, expect } from 'vitest';
import { buildSummaryPdf } from '../../../src/modules/reports/pdf.js';

async function extractText(buf) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(buf), useSystemFonts: false }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    text += content.items.map((it) => it.str).join('') + '\n';
  }
  return { text, pages: doc.numPages };
}

const input = {
  room: { id: 1, name: 'ห้องเซิร์ฟเวอร์ A' },
  from: Date.UTC(2026, 9, 1), to: Date.UTC(2026, 9, 8),
  tempMin: 18, tempMax: 27,
  perSensor: [{ sensorId: 1, name: 'เซนเซอร์ 1', avg: 24.5, min: 22.1, max: 28.3, inRangePct: 97.5, coveragePct: 99 }],
  daily: [{ date: '2026-10-01', sensorId: 1, name: 'เซนเซอร์ 1', avg: 24.5, min: 22.1, max: 28.3 }],
  incidents: [{ id: 7, type: 'temp_out_of_range', target: 'เซนเซอร์ 1', state: 'open', opened_at: Date.UTC(2026, 9, 2), closed_at: null }],
  generatedBy: 'staff', timezone: 'Asia/Bangkok',
};

test('builds a PDF whose text has the Thai title and room name', async () => {
  const buf = await buildSummaryPdf(input);
  expect(Buffer.isBuffer(buf)).toBe(true);
  expect(buf.subarray(0, 4).toString()).toBe('%PDF');
  const { text } = await extractText(buf);
  expect(text).toContain('รายงานอุณหภูมิ');
  expect(text).toContain('ห้องเซิร์ฟเวอร์ A');
  expect(text).toMatch(/หน้า 1\/1/);
});

test('renders with empty tables', async () => {
  const buf = await buildSummaryPdf({ ...input, perSensor: [], daily: [], incidents: [] });
  expect(buf.subarray(0, 4).toString()).toBe('%PDF');
});

test('PDF shows data coverage next to the in-range figure; low coverage says ข้อมูลไม่พอ instead of the big %', async () => {
  const full = (await extractText(await buildSummaryPdf(input))).text;
  expect(full).toContain('ความครบถ้วนของข้อมูล');
  expect(full).toContain('97.5%');
  expect(full).toContain('99%');
  expect(full).not.toContain('ข้อมูลไม่พอ');
  const low = { ...input, perSensor: [{ ...input.perSensor[0], inRangePct: 100, coveragePct: 4.2 }], coverageMinPct: 50 };
  const { text } = await extractText(await buildSummaryPdf(low));
  expect(text).toContain('ข้อมูลไม่พอ');
  expect(text).toContain('ความครบถ้วนของข้อมูล'); // the column header: the coverage is printed once, in its own column
  expect(text).toContain('4%');
  expect(text).not.toMatch(/ครบ 4%/); // ... not repeated inside the in-range cell
  expect(text).toMatch(/ในเกณฑ์ 100\.0%/); // the in-range figure stays, small
});

test('data under 1% of the period prints <1%, not 0%', async () => {
  const low = { ...input, perSensor: [{ ...input.perSensor[0], inRangePct: 100, coveragePct: 0.3 }], coverageMinPct: 50 };
  const { text } = await extractText(await buildSummaryPdf(low));
  expect(text).toContain('<1%');
  expect(text).not.toMatch(/ครบ 0%/);
});

test('the threshold comes from the caller (coverageMinPct)', async () => {
  const low = { ...input, perSensor: [{ ...input.perSensor[0], coveragePct: 40 }], coverageMinPct: 30 };
  expect((await extractText(await buildSummaryPdf(low))).text).not.toContain('ข้อมูลไม่พอ');
});

test('incident table uses the Thai type and state labels, never raw codes', async () => {
  const incidents = [
    { id: 7, type: 'temp_out_of_range', target: 'เซนเซอร์ 1', state: 'open', opened_at: Date.UTC(2026, 9, 2), closed_at: null, detail: { direction: 'high' } },
    { id: 8, type: 'sensor_offline', target: 'เซนเซอร์ 2', state: 'auto_resolved', opened_at: Date.UTC(2026, 9, 3), closed_at: Date.UTC(2026, 9, 4) },
  ];
  const { text } = await extractText(await buildSummaryPdf({ ...input, incidents }));
  expect(text).toContain('อุณหภูมิเกินเกณฑ์');
  expect(text).toContain('เซนเซอร์ไม่ส่งข้อมูล');
  expect(text).toContain('กลับปกติเอง');
  expect(text).not.toContain('sensor_offline');
  expect(text).not.toContain('temp_out_of_range');
  expect(text).not.toContain('หายเอง');
});

test('g4b-fix: the incident table titles a never-reported sensor "ยังไม่เคยส่งข้อมูล", others keep "ไม่ส่งข้อมูล"', async () => {
  const mk = (id, detail) => ({ id, type: 'sensor_offline', target: 'เซนเซอร์ 1', state: 'open', opened_at: Date.UTC(2026, 9, 2), closed_at: null, detail });
  const { text } = await extractText(await buildSummaryPdf({ ...input, incidents: [mk(8, { neverReported: true }), mk(9, { offlineSince: 1 })] }));
  expect(text).toContain('เซนเซอร์ยังไม่เคยส่งข้อมูล');
  expect(text).toContain('เซนเซอร์ไม่ส่งข้อมูล');
});

test('g3: a sensor whose centre was closed for the whole range prints "ศูนย์ปิด", not ข้อมูลไม่พอ / 0%', async () => {
  const closed = { ...input, perSensor: [{ ...input.perSensor[0], avg: null, min: null, max: null, inRangePct: null, coveragePct: 0, closed: true }], coverageMinPct: 50 };
  const { text } = await extractText(await buildSummaryPdf(closed));
  expect(text).toContain('ศูนย์ปิดตลอดช่วง');
  expect(text).not.toContain('ข้อมูลไม่พอ');
});
