import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';
import { openDb } from '../../backend/src/core/db.js';
import { seedHistory, cleanupHistory } from '../g9-seed.js';

// g9-chart-zoom final re-check: interactive states the main shots spec does not cover.
//   SHOTS_DIR=... npx playwright test -c e2e/screenshots.config.js g9-recheck
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g9-chart-zoom\recheck`;
const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const withDb = (fn) => { const db = openDb(DB); try { return fn(db); } finally { db.close(); } };
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const MIN = 60_000;
const HOUR = 60 * MIN;

test.describe.configure({ mode: 'serial' });
let seeded;
test.beforeAll(() => {
  seeded = withDb((db) => {
    const s = seedHistory(db);
    // a second incident 3 minutes after the seeded one, on another sensor: the two marks merge into one with a count
    db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at, closed_at, trigger_value) VALUES ('temp_out_of_range', 'sensor', ?, 'auto_resolved', ?, ?, 28.44)")
      .run(s.sensors[1] ?? s.sensors[0], s.spikeFrom + 3 * MIN, s.spikeTo);
    return s;
  });
});
test.afterAll(() => { withDb((db) => cleanupHistory(db)); });

for (const [sizeName, viewport] of Object.entries(SIZES)) {
  for (const role of ['admin', 'staff']) {
    test(`g9 recheck ${role} ${sizeName}`, async ({ browser }) => {
      test.setTimeout(240_000);
      fs.mkdirSync(OUT, { recursive: true });
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL, hasTouch: sizeName === 'phone' });
      const page = await ctx.newPage();
      const log = [];
      const snap = async (name) => {
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(OUT, `${name}-${role}-${sizeName}.png`) });
      };
      const chart = page.getByTestId('zoomable-chart');

      // merged incident marks (two incidents 3 minutes apart): one mark with "2", the popover lists both with sensor names
      await page.goto('/history');
      await expect(chart).toBeVisible();
      const many = chart.getByRole('button', { name: /^เหตุการณ์ 2 รายการ$/ });
      await expect(many).toHaveCount(1);
      await many.scrollIntoViewIfNeeded();
      if (sizeName === 'desktop') await many.hover(); else await many.click();
      const pop = page.getByTestId('incident-popover');
      await expect(pop).toBeVisible();
      await expect(pop.getByRole('link', { name: 'ดูเหตุการณ์' })).toHaveCount(2);
      await page.evaluate(() => globalThis.window.scrollBy(0, -120));
      await snap('r1-marks-merged-popover');

      if (sizeName === 'desktop') {
        // keyboard: focus the mark, Tab reaches the first link inside the popover (popover stays open)
        await page.mouse.move(0, 0);
        await many.focus();
        await expect(pop).toBeVisible();
        await page.keyboard.press('Tab');
        const active = await page.evaluate(() => globalThis.document.activeElement?.textContent);
        log.push(`tab from mark → "${active}"`);
        expect(active).toBe('ดูเหตุการณ์');
        await expect(pop).toBeVisible();
        await snap('r2-keyboard-link-focus');

        // keyboard: the sliders are hidden on a wide screen until one has focus
        await page.getByLabel('เริ่มต้นช่วงที่ดู').focus();
        await expect(chart.getByTestId('zoom-sliders')).toBeVisible();
        const box = await chart.getByTestId('zoom-sliders').boundingBox();
        log.push(`sliders box on focus ${JSON.stringify(box)}`);
        expect(box.width).toBeGreaterThan(200);
        await snap('r3-keyboard-slider-visible');
      }

      // 30 days, zoom across the start of raw retention (raw seeded only for the last 7 h): the line is drawn on both sides
      await page.goto('/history');
      await page.getByRole('button', { name: '30 วัน' }).click();
      await expect(chart).toBeVisible();
      const end = chart.getByLabel('สิ้นสุดช่วงที่ดู');
      const start = chart.getByLabel('เริ่มต้นช่วงที่ดู');
      const max = Number(await end.getAttribute('max'));
      // window [top - 9 h, top - 4 h] (5 h → raw, raw only covers its last 3 h)
      const offset = Math.max(0, Math.round((Date.now() - seeded.top) / MIN));
      await end.focus(); // wide screen: the sliders show on keyboard focus
      await end.fill(String(Math.max(0, max - offset - 4 * 60)));
      await start.focus();
      await start.fill(String(Math.max(0, max - offset - 9 * 60)));
      await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeVisible();
      await expect(chart.getByText('กำลังโหลดข้อมูลละเอียด')).toHaveCount(0, { timeout: 15_000 });
      const pts = await chart.locator('.recharts-line-curve').first().getAttribute('d');
      log.push(`30d zoom line path length ${pts?.length ?? 0}`);
      await chart.scrollIntoViewIfNeeded();
      await snap('r4-30d-zoom-raw-edge');

      // closed hours on a phone, via the sliders (first night of the 3-day seeded data)
      if (sizeName === 'phone') {
        await page.goto('/history');
        await expect(chart).toBeVisible();
        const e2 = chart.getByLabel('สิ้นสุดช่วงที่ดู');
        const m2 = Number(await e2.getAttribute('max'));
        await e2.fill(String(Math.round(m2 * 0.45)));
        await expect(chart.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeVisible();
        await chart.scrollIntoViewIfNeeded();
        await snap('r5-phone-zoom-closed-hours');
      }

      fs.appendFileSync(path.join(OUT, 'log.txt'), `${role} ${sizeName}: ${log.join(' | ')}\n`);
      await ctx.close();
    });
  }
}
