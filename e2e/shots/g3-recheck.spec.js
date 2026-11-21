import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// g3-data final re-check (Opus) — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g3-recheck
// Every page that shows coverage / % in range / history values, admin + staff, 1280 and 390.
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g3-data\recheck`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const DB = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '.tmp', 'itsc.sqlite');
const MIN = 60_000;

function seedHistory(sensorId) {
  const db = new Database(DB);
  try {
    const now = Math.floor(Date.now() / MIN) * MIN;
    const ins = db.prepare('INSERT OR REPLACE INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples, avg_raw) VALUES (?,?,?,?,?,50,2,?)');
    db.transaction(() => {
      for (let i = 1; i <= 180; i += 1) {
        const avg = 24 + Math.sin(i / 20) * 2.5; // crosses 26 → some "นอกเกณฑ์" rows in calibrated mode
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
  test(`g3 recheck ${sizeName}`, async ({ browser }) => {
    fs.mkdirSync(OUT, { recursive: true });
    const hscroll = [];
    const mk = async (role) => {
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL, acceptDownloads: true });
      return { ctx, page: await ctx.newPage() };
    };
    const admin = await mk('admin');
    const staff = await mk('staff');
    const sensors = (await (await admin.page.request.get('/api/sensors')).json()).sensors;
    const s1 = sensors.find((s) => s.name === 'เซนเซอร์ 1');
    seedHistory(s1.id);

    for (const [role, { page }] of [['admin', admin], ['staff', staff]]) {
      const snap = async (name, full = true) => {
        await page.waitForTimeout(600);
        const over = await page.evaluate(() => { const el = globalThis.document.documentElement; return el.scrollWidth - el.clientWidth; });
        if (over > 0) hscroll.push(`${role}:${name}:${over}`);
        await page.screenshot({ path: path.join(OUT, `${name}-${role}-${sizeName}.png`), fullPage: full });
      };
      await page.goto('/');
      await expect(page.getByText(/ความครบถ้วน|ข้อมูลไม่พอ|ในเกณฑ์/).first()).toBeVisible();
      await snap('01-dashboard');

      await page.goto('/history');
      await expect(page.getByRole('table')).toBeVisible();
      await snap('02-history-calibrated-top', false);
      await page.getByLabel('สถานะ').selectOption('out');
      await page.waitForTimeout(800);
      await snap('03-history-calibrated-out');
      await page.getByLabel('ค่าที่แสดง').selectOption('raw');
      await page.waitForTimeout(900);
      await expect(page.getByLabel('สถานะ')).toBeDisabled();
      await expect(page.getByLabel('สถานะ')).toHaveValue('all');
      await expect(page.getByRole('columnheader', { name: 'สถานะ' })).toHaveCount(0);
      await snap('04-history-raw-top', false);
      await page.getByRole('table').scrollIntoViewIfNeeded();
      await snap('05-history-raw-table', false);
      await page.getByLabel('สถานะ').hover({ force: true });
      await snap('06-history-raw-status-hover', false);
      await page.getByRole('button', { name: '7 วัน' }).click();
      await page.waitForTimeout(900);
      await page.evaluate(() => globalThis.scrollTo(0, 0));
      await snap('07-history-raw-7d', false);
      await page.getByRole('button', { name: 'เมื่อวาน' }).click();
      await page.waitForTimeout(900);
      await snap('08-history-raw-yesterday-empty', false);
      // switching back restores the status filter that was chosen before raw mode
      await page.getByRole('button', { name: 'วันนี้' }).click();
      await page.getByLabel('ค่าที่แสดง').selectOption('calibrated');
      await page.waitForTimeout(900);
      await expect(page.getByLabel('สถานะ')).toHaveValue('out');
      await snap('09-history-back-to-calibrated', false);

      await page.goto(`/admin/sensors/${s1.id}`);
      await page.waitForTimeout(1200);
      await snap('10-sensor-detail');
      await page.goto('/admin/rooms/1');
      await page.waitForTimeout(1200);
      await snap('11-centre-page');
    }
    // a centre closed for the whole 24 h (open on Wednesday only): "ศูนย์ปิดตลอด 24 ชั่วโมงล่าสุด", not "no data"
    const db = new Database(DB);
    const saved = db.prepare('SELECT * FROM room_hours WHERE room_id = 1').all();
    const today = new Date(Date.now() + 7 * 3600_000).getUTCDay(); // 0 = Sunday (Bangkok)
    const wd = ((today + 3) % 7) || 7; // three days ahead: not today, not yesterday
    db.prepare('DELETE FROM room_hours WHERE room_id = 1').run();
    db.prepare("INSERT INTO room_hours(room_id, weekday, open_time, close_time) VALUES (1, ?, '08:30', '09:00')").run(wd);
    try {
      for (const [role, { page }] of [['admin', admin], ['staff', staff]]) {
        await page.goto('/');
        await expect(page.getByText('ศูนย์ปิดตลอด 24 ชั่วโมงล่าสุด')).toBeVisible();
        await page.waitForTimeout(600);
        await page.screenshot({ path: path.join(OUT, `12-dashboard-closed-24h-${role}-${sizeName}.png`), fullPage: true });
      }
    } finally {
      db.prepare('DELETE FROM room_hours WHERE room_id = 1').run();
      const ins = db.prepare('INSERT INTO room_hours(room_id, weekday, open_time, close_time) VALUES (?,?,?,?)');
      for (const h of saved) ins.run(h.room_id, h.weekday, h.open_time, h.close_time);
      db.close();
    }
    expect(hscroll, `horizontal scroll: ${hscroll.join(', ')}`).toEqual([]);
    await admin.ctx.close();
    await staff.ctx.close();
  });
}
