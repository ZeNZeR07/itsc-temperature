import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';
import { openDb } from '../../backend/src/core/db.js';
import { seedHistory, cleanupHistory } from '../g9-seed.js';

// g9-chart-zoom: the real recharts chart on the History page — drag to zoom, finer data for the zoomed span, reset, closed hours, incident mark.
const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const withDb = (fn) => { const db = openDb(DB); try { return fn(db); } finally { db.close(); } };

let seeded;
test.beforeAll(() => { seeded = withDb((db) => seedHistory(db)); });
test.afterAll(() => { withDb((db) => cleanupHistory(db)); });

test.use({ storageState: storageStateFor('staff') });

const chartBox = async (page) => {
  const box = await page.locator('[data-testid="zoomable-chart"] .recharts-surface').first().boundingBox();
  // plot area: 60 px of Y axis on the left, 16 px margin on the right
  return { x: box.x + 60, y: box.y + 20, w: box.width - 76, h: box.height - 60 };
};

test('history chart: drag zooms in with finer data, reset and double-click go back', async ({ page }) => {
  await page.goto('/history');
  const chart = page.getByTestId('zoomable-chart');
  await expect(chart).toBeVisible();
  await expect(chart.getByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeVisible();
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toHaveCount(0);
  // allowed-range band + closed hours + incident mark are on the chart
  const legend = chart.getByRole('list', { name: 'คำอธิบายกราฟ' });
  await expect(legend).toContainText('ช่วงที่ยอมรับได้');
  await expect(legend).toContainText('ศูนย์ปิด');
  // the seeded incident has a mark (global-setup's open incident on the same sensor may add another once the live data reaches it)
  await expect(chart.getByRole('button', { name: /^เหตุการณ์: / }).first()).toBeVisible();

  // drag across ~3 % of the plot (about 1.5 h of the 2 days): zoom + a request for raw values of just that span
  const b = await chartBox(page);
  const finer = page.waitForRequest((r) => r.url().includes('/api/readings/history') && r.url().includes('bucket=raw') && !r.url().includes('bucket=auto'));
  await page.mouse.move(b.x + b.w * 0.82, b.y + b.h / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.w * 0.85, b.y + b.h / 2, { steps: 5 });
  await expect(chart.getByTestId('zoom-selection')).toBeVisible();
  await page.mouse.up();
  await expect(chart.getByTestId('zoom-status')).toContainText('ช่วงที่ซูม:');
  const req = await finer;
  const q = new URL(req.url()).searchParams;
  expect(Number(q.get('to')) - Number(q.get('from'))).toBeLessThan(6 * 3600_000);
  expect(Number.isInteger(Number(q.get('from'))) && Number.isInteger(Number(q.get('to')))).toBe(true);
  expect((await req.response()).status()).toBe(200); // a fractional from/to used to get 400: no finer data at all
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeVisible();
  await expect(chart.getByText('กำลังโหลดข้อมูลละเอียด')).toHaveCount(0, { timeout: 10_000 });

  await chart.getByRole('button', { name: 'รีเซ็ตซูม' }).click();
  await expect(chart.getByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeVisible();

  // double-click on the plot also resets
  await page.mouse.move(b.x + b.w * 0.2, b.y + b.h / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.w * 0.4, b.y + b.h / 2, { steps: 5 });
  await page.mouse.up();
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeVisible();
  await page.mouse.dblclick(b.x + b.w * 0.5, b.y + b.h / 2);
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toHaveCount(0);

  // changing the range drops a zoom
  await page.mouse.move(b.x + b.w * 0.2, b.y + b.h / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.w * 0.4, b.y + b.h / 2, { steps: 5 });
  await page.mouse.up();
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeVisible();
  await page.getByRole('button', { name: '7 วัน' }).click();
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toHaveCount(0);
});

test('history chart: the incident mark names the incident and links to its page', async ({ page }) => {
  await page.goto('/history');
  const marks = page.getByRole('button', { name: /^เหตุการณ์: / });
  await expect(marks.first()).toBeVisible();
  // global-setup's open incident (opened "now", same sensor) can be a second mark: hover each until the seeded one's popover shows
  const pop = page.getByTestId('incident-popover');
  const link = pop.getByRole('link', { name: 'ดูเหตุการณ์' });
  let found = false;
  for (let i = 0; i < await marks.count() && !found; i += 1) {
    await marks.nth(i).hover();
    await expect(pop).toBeVisible();
    found = (await link.getAttribute('href')) === `/incidents/${seeded.incidentId}`;
  }
  expect(found).toBe(true);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/incidents/${seeded.incidentId}$`));
  await expect(page.getByTestId('zoomable-chart')).toBeVisible(); // the incident page has the same chart
});

test('phone: the sliders under the chart zoom without touching the plot', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: storageStateFor('staff'), viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto('/history');
  const chart = page.getByTestId('zoomable-chart');
  await expect(chart).toBeVisible();
  await expect(chart.getByText('เลื่อนแถบด้านล่างเพื่อเลือกช่วงที่ต้องการดู')).toBeVisible();
  const end = chart.getByLabel('สิ้นสุดช่วงที่ดู');
  await expect(end).toBeVisible();
  await end.focus();
  for (let i = 0; i < 30; i += 1) await end.press('ArrowLeft'); // keyboard works as well
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeVisible();
  const over = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
  await ctx.close();
});

test('zooming into a span without raw rows (older than raw retention / a gap) keeps the chart and its reset button', async ({ page }) => {
  await page.goto('/history');
  const chart = page.getByTestId('zoomable-chart');
  await expect(chart).toBeVisible();
  const end = chart.getByLabel('สิ้นสุดช่วงที่ดู');
  const max = Number(await end.getAttribute('max'));
  // the seed keeps raw rows for the last 7 h only: ~5 h early in the 2-day view has 1-minute values but no raw rows
  const finer = page.waitForResponse((r) => r.url().includes('/api/readings/history') && r.url().includes('bucket=raw'));
  await end.fill(String(Math.round(max * 0.1)), { force: true });
  expect((await (await finer).json()).series.every((s) => s.points.length === 0)).toBe(true);
  await expect(chart.getByText('กำลังโหลดข้อมูลละเอียด')).toHaveCount(0, { timeout: 10_000 });
  await expect(chart).toBeVisible();
  await expect(chart.locator('.recharts-line-curve').first()).toBeVisible();
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeVisible();
});

test('sensor page, raw tab: the incident mark names the sensor and links to the incident; zoomed in the Y axis follows the data, not the band', async ({ page }) => {
  const sensors = (await (await page.request.get('/api/sensors')).json()).sensors;
  const target = sensors.find((s) => s.id === seeded.sensors[2]);
  await page.goto(`/admin/sensors/${target.id}?tab=raw`);
  await page.getByLabel('ช่วงเวลา').selectOption('6');
  const chart = page.getByTestId('zoomable-chart');
  await expect(chart).toBeVisible();
  const marks = chart.getByRole('button', { name: /^เหตุการณ์/ });
  await expect(marks.first()).toBeVisible();
  const pop = page.getByTestId('incident-popover');
  const link = pop.getByRole('link', { name: 'ดูเหตุการณ์' });
  let found = false;
  for (let i = 0; i < await marks.count() && !found; i += 1) {
    await marks.nth(i).hover();
    await expect(pop).toBeVisible();
    found = (await link.getAttribute('href')) === `/incidents/${seeded.incidentId}`;
  }
  expect(found).toBe(true);
  await expect(pop).toContainText(target.name); // which sensor
  await expect(pop).toContainText('อุณหภูมิ');
  await page.mouse.move(0, 0);

  // zoom into a calm stretch (the 6 h before the spike): 0.3 °C-ish differences must not be squashed into an 18–26 band-wide axis
  const b = await chartBox(page);
  await page.mouse.move(b.x + b.w * 0.03, b.y + b.h / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.w * 0.12, b.y + b.h / 2, { steps: 5 });
  await page.mouse.up();
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeVisible();
  // Y ticks read "23.0" (1 decimal); the X ticks are times ("10:00")
  const yTicks = async () => (await chart.locator('.recharts-cartesian-axis-tick-value').allTextContents())
    .map((t) => t.replace(/\s|°C/g, '')).filter((t) => /^\d+\.\d$/.test(t)).map(Number);
  await expect.poll(async () => (await yTicks()).length).toBeGreaterThan(1);
  expect(Math.min(...await yTicks())).toBeGreaterThanOrEqual(20); // the allowed band starts at 18: it would pull the axis down to it
});

test('aircon incident page: the "~" estimate chart is zoomable and never shows a confidence %', async ({ page }) => {
  test.skip(!seeded.acIncidentId, 'no aircon in the e2e database');
  await page.goto(`/incidents/${seeded.acIncidentId}`);
  const graph = page.getByTestId('ac-graph');
  await expect(graph).toBeVisible();
  const chart = graph.getByTestId('zoomable-chart');
  await expect(chart.getByRole('list', { name: 'คำอธิบายกราฟ' })).toContainText('~แอร์');
  await expect(chart.getByRole('list', { name: 'คำอธิบายกราฟ' })).toContainText('ช่วงที่ยอมรับได้');
  await expect(chart.getByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeVisible();
  await chart.scrollIntoViewIfNeeded(); // the mouse only reaches what is inside the window
  const b = await chartBox(page);
  await page.mouse.move(b.x + b.w * 0.3, b.y + b.h / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.w * 0.6, b.y + b.h / 2, { steps: 5 });
  await page.mouse.up();
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeVisible();
  await expect(chart.getByTestId('zoom-status')).toContainText('ช่วงที่ซูม:');
  await expect(graph).not.toContainText(/ความมั่นใจ|confidence/i);
  await chart.getByRole('button', { name: 'รีเซ็ตซูม' }).click();
  await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toHaveCount(0);
});
