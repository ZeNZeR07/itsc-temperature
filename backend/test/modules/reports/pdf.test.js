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
  perSensor: [{ sensorId: 1, name: 'เซนเซอร์ 1', avg: 24.5, min: 22.1, max: 28.3, inRangePct: 97.5 }],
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

test('incident table uses the Thai type and state labels, never raw codes', async () => {
  const incidents = [
    { id: 7, type: 'temp_out_of_range', target: 'เซนเซอร์ 1', state: 'open', opened_at: Date.UTC(2026, 9, 2), closed_at: null },
    { id: 8, type: 'sensor_offline', target: 'เซนเซอร์ 2', state: 'auto_resolved', opened_at: Date.UTC(2026, 9, 3), closed_at: Date.UTC(2026, 9, 4) },
  ];
  const { text } = await extractText(await buildSummaryPdf({ ...input, incidents }));
  expect(text).toContain('อุณหภูมินอกเกณฑ์');
  expect(text).toContain('เซนเซอร์หยุดส่งข้อมูล');
  expect(text).toContain('กลับปกติเอง');
  expect(text).not.toContain('sensor_offline');
  expect(text).not.toContain('temp_out_of_range');
  expect(text).not.toContain('หายเอง');
});
