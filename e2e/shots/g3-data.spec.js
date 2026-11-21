import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// g3-data UI check — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g3-data
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g3-data`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const DB = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '.tmp', 'itsc.sqlite');
const MIN = 60_000;

// minutes of the last 3 h carry avg_raw (offset -0.5 → raw is 0.5 higher), the minutes of yesterday predate the backfill (avg_raw NULL)
function seedHistory(sensorId) {
  const db = new Database(DB);
  try {
    const now = Math.floor(Date.now() / MIN) * MIN;
    const ins = db.prepare('INSERT OR REPLACE INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples, avg_raw) VALUES (?,?,?,?,?,50,2,?)');
    db.transaction(() => {
      for (let i = 1; i <= 180; i += 1) {
        const avg = 24 + Math.sin(i / 20);
        ins.run(now - i * MIN, sensorId, avg, avg - 0.1, avg + 0.1, avg + 0.5);
      }
      for (let i = 1; i <= 120; i += 1) {
        const avg = 23 + Math.sin(i / 15);
        ins.run(now - 30 * 3600_000 - i * MIN, sensorId, avg, avg - 0.1, avg + 0.1, null);
      }
    })();
  } finally {
    db.close();
  }
}

for (const [sizeName, viewport] of Object.entries(SIZES)) {
  test(`g3 shots ${sizeName}`, async ({ browser }) => {
    fs.mkdirSync(OUT, { recursive: true });
    const hscroll = [];
    const mk = async (role) => {
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL, acceptDownloads: true });
      return { ctx, page: await ctx.newPage() };
    };
    const snapOf = (page, role) => async (name) => {
      await page.waitForTimeout(500);
      const over = await page.evaluate(() => { const el = globalThis.document.documentElement; return el.scrollWidth - el.clientWidth; });
      if (over > 0) hscroll.push(`${role}:${name}:${over}`);
      await page.screenshot({ path: path.join(OUT, `${name}-${role}-${sizeName}.png`), fullPage: true });
    };
    const admin = await mk('admin');
    const staff = await mk('staff');
    const sensors = (await (await admin.page.request.get('/api/sensors')).json()).sensors;
    seedHistory(sensors.find((s) => s.name === 'เซนเซอร์ 1').id);

    for (const [role, { page }] of [['admin', admin], ['staff', staff]]) {
      const snap = snapOf(page, role);
      await page.goto('/history');
      await expect(page.getByLabel('ค่าที่แสดง')).toBeVisible();
      await expect(page.getByRole('table')).toBeVisible();
      await snap('1-history-calibrated');
      const firstCal = await page.locator('tbody tr').first().locator('td').nth(2).innerText();
      await page.getByLabel('ค่าที่แสดง').selectOption('raw');
      await expect(page.getByText(/ไม่มีค่าดิบเก็บไว้/)).toBeVisible();
      await expect(page.getByRole('table')).toBeVisible();
      await page.waitForTimeout(600);
      const firstRaw = await page.locator('tbody tr').first().locator('td').nth(2).innerText();
      expect(firstRaw).not.toBe(firstCal); // offset ≠ 0: the raw value differs
      await snap('2-history-raw');
      await page.evaluate(() => globalThis.scrollTo(0, 0));
      await page.screenshot({ path: path.join(OUT, `2b-history-raw-top-${role}-${sizeName}.png`) }); // viewport only: the full page of a phone is very long
      // yesterday: those minutes have no raw value → empty state
      await page.getByRole('button', { name: 'เมื่อวาน' }).click();
      await page.waitForTimeout(800);
      await snap('3-history-raw-empty-yesterday');
      await page.screenshot({ path: path.join(OUT, `3b-history-raw-empty-top-${role}-${sizeName}.png`) });
      await page.getByRole('button', { name: 'วันนี้' }).click();
      await page.waitForTimeout(800);
      // review round: raw mode has no status filter/column, headers say raw, and 7 days says from when raw values exist
      await expect(page.getByLabel('สถานะ')).toBeDisabled();
      await expect(page.getByRole('columnheader', { name: 'เฉลี่ย (ค่าดิบ)' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'สถานะ' })).toHaveCount(0);
      await expect(page.getByTestId('chart-values-label')).toBeVisible();
      await snap('5-history-raw-headers');
      await page.getByRole('button', { name: '7 วัน' }).click();
      await page.waitForTimeout(900);
      await expect(page.getByText(/มีค่าดิบตั้งแต่/)).toBeVisible();
      await page.evaluate(() => globalThis.scrollTo(0, 0));
      await page.screenshot({ path: path.join(OUT, `6-history-raw-7d-top-${role}-${sizeName}.png` ) });
      await page.getByRole('button', { name: 'วันนี้' }).click();
      await page.waitForTimeout(800);
      // calibrated with the status filter (y-axis labels must not be clipped)
      await page.getByLabel('ค่าที่แสดง').selectOption('calibrated');
      await page.getByLabel('สถานะ').selectOption('out');
      await page.waitForTimeout(800);
      await snap('7-history-calibrated-out');
      await page.getByLabel('สถานะ').selectOption('all');
      await page.getByLabel('ค่าที่แสดง').selectOption('raw');
      await page.waitForTimeout(800);
      // CSV export in raw mode
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'ส่งออก CSV' }).click()]);
      const file = path.join(OUT, `csv-raw-${role}-${sizeName}.csv`);
      await dl.saveAs(file);
      const head = fs.readFileSync(file, 'utf8').split('\r\n')[0];
      expect(head).toContain('เฉลี่ยค่าดิบ (°C)');
      expect(dl.suggestedFilename()).toContain('ค่าดิบ');
      await page.getByLabel('ค่าที่แสดง').selectOption('calibrated');
      await page.waitForTimeout(600);
      const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'ส่งออก CSV' }).click()]);
      const file2 = path.join(OUT, `csv-calibrated-${role}-${sizeName}.csv`);
      await dl2.saveAs(file2);
      expect(fs.readFileSync(file2, 'utf8').split('\r\n')[0]).toContain('เฉลี่ย (°C)');
      await page.goto('/');
      await expect(page.getByRole('heading').first()).toBeVisible();
      await snap('4-dashboard');
    }
    expect(hscroll, `horizontal scroll: ${hscroll.join(', ')}`).toEqual([]);
    await admin.ctx.close();
    await staff.ctx.close();
  });
}
