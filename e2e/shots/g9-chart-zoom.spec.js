import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';
import { openDb } from '../../backend/src/core/db.js';
import { seedHistory, cleanupHistory } from '../g9-seed.js';

// g9-chart-zoom UI check — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g9-chart-zoom
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g9-chart-zoom`;
const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const withDb = (fn) => { const db = openDb(DB); try { return fn(db); } finally { db.close(); } };
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

test.describe.configure({ mode: 'serial' });
let seeded;
test.beforeAll(() => { seeded = withDb((db) => seedHistory(db)); });
test.afterAll(() => { withDb((db) => cleanupHistory(db)); });

for (const [sizeName, viewport] of Object.entries(SIZES)) {
  for (const role of ['admin', 'staff', 'viewer']) {
    test(`g9 shots ${role} ${sizeName}`, async ({ browser }) => {
      test.setTimeout(240_000);
      fs.mkdirSync(OUT, { recursive: true });
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL, hasTouch: sizeName === 'phone' });
      const page = await ctx.newPage();
      const hscroll = [];
      const snap = async (name, { full = true } = {}) => {
        // phone: the long tables make a full page unreadable, so show the screen that holds the chart
        if (sizeName === 'phone') {
          full = false;
          const c = page.getByTestId('zoomable-chart');
          if (await c.count()) await c.first().scrollIntoViewIfNeeded();
          await page.evaluate(() => globalThis.window.scrollBy(0, -60));
        }
        await page.waitForTimeout(500);
        const over = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
        if (over > 0) hscroll.push(`${name}:${over}`);
        await page.screenshot({ path: path.join(OUT, `${name}-${role}-${sizeName}.png`), fullPage: full });
      };
      const plot = async () => {
        await page.getByTestId('zoomable-chart').first().scrollIntoViewIfNeeded(); // the mouse only reaches what is inside the window
        const box = await page.locator('[data-testid="zoomable-chart"] .recharts-surface').first().boundingBox();
        return { x: box.x + 60, y: box.y + 20, w: box.width - 76, h: box.height - 60 };
      };
      const drag = async (b, from, to, release = true) => {
        await page.mouse.move(b.x + b.w * from, b.y + b.h / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + b.w * to, b.y + b.h / 2, { steps: 6 });
        if (release) await page.mouse.up();
      };

      // ---- History
      await page.goto('/history');
      await expect(page.getByTestId('zoomable-chart')).toBeVisible();
      await snap('history-1-resting');
      const chart = page.getByTestId('zoomable-chart');
      if (sizeName === 'desktop') {
        const b = await plot();
        await drag(b, 0.78, 0.86, false);
        await snap('history-2-selecting', { full: false });
        // hold the finer request so the "loading" hint can be seen
        await page.route('**/api/readings/history?*bucket=raw*', async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
        await page.mouse.up();
        await expect(chart.getByText('กำลังโหลดข้อมูลละเอียด')).toBeVisible();
        await snap('history-3-loading-finer');
        await expect(chart.getByText('กำลังโหลดข้อมูลละเอียด')).toHaveCount(0, { timeout: 10_000 });
        await page.unroute('**/api/readings/history?*bucket=raw*');
        await snap('history-4-zoomed');
        await chart.getByRole('button', { name: 'รีเซ็ตซูม' }).click();
        // closed hours: zoom across the first night
        await drag(b, 0.05, 0.4);
        await snap('history-5-zoomed-closed-hours');
        await chart.getByRole('button', { name: 'รีเซ็ตซูม' }).click();
        // incident mark with its tooltip
        await chart.getByRole('button', { name: /^เหตุการณ์: / }).first().hover();
        await expect(page.getByTestId('incident-popover')).toBeVisible();
        await snap('history-6-incident-tooltip', { full: false });
      } else {
        // phone: the sliders (a finger-sized thumb) pick the window
        const end = chart.getByLabel('สิ้นสุดช่วงที่ดู');
        await end.scrollIntoViewIfNeeded();
        await snap('history-2-sliders-resting');
        await end.focus();
        for (let i = 0; i < 40; i += 1) await end.press('ArrowLeft');
        await snap('history-3-zoomed-sliders');
        await chart.getByRole('button', { name: 'รีเซ็ตซูม' }).click();
        await chart.getByRole('button', { name: /^เหตุการณ์: / }).first().click();
        await expect(page.getByTestId('incident-popover')).toBeVisible();
        await chart.getByRole('button', { name: /^เหตุการณ์: / }).first().scrollIntoViewIfNeeded();
        await snap('history-4-incident-tooltip', { full: false });
      }

      // raw values while zoomed keeps working
      await page.goto('/history');
      await expect(page.getByTestId('zoomable-chart')).toBeVisible();
      await page.getByLabel('ค่าที่แสดง').selectOption('raw');
      await expect(page.getByTestId('chart-values-label')).toBeVisible();
      await snap('history-7-raw-values');

      // empty: a day with no data
      await page.goto('/history');
      await page.getByRole('button', { name: 'วันนี้' }).click();
      await snap('history-8-today');

      // ---- Dashboard (zoom only)
      await page.goto('/');
      await expect(page.getByTestId('zoomable-chart')).toBeVisible();
      await snap('dashboard');

      // ---- Incident page
      await page.goto(`/incidents/${seeded.incidentId}`);
      await expect(page.getByTestId('zoomable-chart')).toBeVisible();
      await snap('incident-detail');
      if (sizeName === 'desktop') {
        const b = await plot();
        await drag(b, 0.3, 0.6);
        await snap('incident-detail-zoomed');
      }

      // ---- Aircon incident (the "~" estimate chart)
      if (seeded.acIncidentId) {
        await page.goto(`/incidents/${seeded.acIncidentId}`);
        await expect(page.getByTestId('ac-graph')).toBeVisible();
        await snap('incident-ac');
        if (sizeName === 'desktop') {
          const b = await plot();
          await drag(b, 0.3, 0.6);
          await snap('incident-ac-zoomed');
        }
      }

      // ---- Sensor page, raw tab (staff / admin only)
      if (role !== 'viewer') {
        const sensors = (await (await page.request.get('/api/sensors')).json()).sensors;
        await page.goto(`/admin/sensors/${sensors[2].id}?tab=raw`);
        await page.getByLabel('ช่วงเวลา').selectOption('6');
        await expect(page.getByTestId('zoomable-chart')).toBeVisible();
        await snap('sensor-raw');
        // the incident mark names the sensor (hover on a wide screen, tap on a phone)
        const sensorMark = page.getByTestId('zoomable-chart').getByRole('button', { name: /^เหตุการณ์/ }).first();
        await sensorMark.scrollIntoViewIfNeeded();
        if (sizeName === 'desktop') await sensorMark.hover(); else await sensorMark.click();
        await expect(page.getByTestId('incident-popover')).toBeVisible();
        await snap('sensor-raw-incident-tooltip', { full: false });
        if (sizeName === 'desktop') {
          await page.mouse.move(0, 0);
          const b = await plot();
          await drag(b, 0.2, 0.5);
          await snap('sensor-raw-zoomed');
        }
        await page.goto(`/admin/sensors/${sensors[2].id}?tab=raw`);
        await page.getByLabel('ช่วงเวลา').selectOption('24');
        await expect(page.getByTestId('zoomable-chart')).toBeVisible();
        await snap('sensor-raw-24h');
      }

      // ---- Calibration compare (zoom only): lives in the calibration tab of a sensor
      if (role !== 'viewer') {
        const sensors = (await (await page.request.get('/api/sensors')).json()).sensors;
        await page.goto(`/admin/sensors/${sensors[0].id}?tab=calibration`);
        await page.getByRole('button', { name: 'เปรียบเทียบกับเซนเซอร์อื่นที่วางชิดกัน' }).click();
        await page.getByLabel(/^เซนเซอร์ 1/).check();
        await page.getByLabel(/^เซนเซอร์ 2/).check();
        await page.getByRole('button', { name: 'แสดงกราฟ' }).click();
        await expect(page.getByTestId('zoomable-chart')).toBeVisible();
        await snap('calibration-compare');
        if (sizeName === 'desktop') {
          const b = await plot();
          await drag(b, 0.3, 0.6);
          await snap('calibration-compare-zoomed');
        }
      }

      await ctx.close();
      expect(hscroll, `horizontal scroll: ${hscroll.join(', ')}`).toEqual([]);
    });
  }
}
