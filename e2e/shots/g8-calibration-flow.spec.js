import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';
import { openDb } from '../../backend/src/core/db.js';

// g8-calibration-flow UI check — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g8-calibration-flow
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g8-calibration-flow`;
const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const withDb = (fn) => { const db = openDb(DB); try { return fn(db); } finally { db.close(); } };
const MIN = 60_000;
const HOUR = 60 * MIN;
const REF = 'อุณหภูมิจากเครื่องวัดอ้างอิง (°C)';
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

const mkSession = (sensorId, startedAt, { status = 'open', by = 1, offset = null, error = null } = {}) => withDb((db) => Number(db.prepare(
  'INSERT INTO calibration_sessions(sensor_id, started_by, started_at, status, result_offset, result_error) VALUES (?, ?, ?, ?, ?, ?)',
).run(sensorId, by, startedAt, status, offset, error).lastInsertRowid));
const mkPoints = (sessionId, rows) => withDb((db) => {
  const ins = db.prepare('INSERT INTO calibration_points(session_id, at, reference_temp, sensor_temp) VALUES (?, ?, ?, ?)');
  for (const [at, ref, sensor] of rows) ins.run(sessionId, at, ref, sensor);
});

test.describe.configure({ mode: 'serial' });

for (const [sizeName, viewport] of Object.entries(SIZES)) {
  test(`g8 shots ${sizeName}`, async ({ browser }) => {
    test.setTimeout(240_000);
    fs.mkdirSync(OUT, { recursive: true });
    // each size starts from no calibration rounds, so desktop + phone can run in one go (the e2e DB is a throw-away copy)
    withDb((db) => { db.prepare('DELETE FROM calibration_points').run(); db.prepare('DELETE FROM calibration_sessions').run(); });
    const hscroll = [];
    const mk = async (role) => {
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
      return { ctx, page: await ctx.newPage() };
    };
    const admin = await mk('admin');
    const staff = await mk('staff');
    const a = admin.page;
    const snapOf = (page, role) => async (name, { full = true } = {}) => {
      await page.waitForTimeout(500);
      const over = await page.evaluate(() => { const el = globalThis.document.documentElement; return el.scrollWidth - el.clientWidth; });
      if (over > 0) hscroll.push(`${role}:${name}:${over}`);
      await page.screenshot({ path: path.join(OUT, `${name}-${role}-${sizeName}.png`), fullPage: full });
    };
    const snapA = snapOf(a, 'admin');
    const snapS = snapOf(staff.page, 'staff');

    const sensors = (await (await a.request.get('/api/sensors')).json()).sensors;
    const sensorOf = (name) => sensors.find((s) => s.name === name);
    const s1 = sensorOf('เซนเซอร์ 1');
    const s2 = sensorOf('เซนเซอร์ 2');
    const s3 = sensorOf('เซนเซอร์ 3');
    const url = (s) => `/admin/sensors/${s.id}?tab=calibration`;
    const now = () => Date.now();

    // 0. nothing yet: empty history
    await a.goto(url(s1));
    await expect(a.getByText('ยังไม่เคยสอบเทียบ')).toBeVisible();
    await snapA('01-empty');
    await staff.page.goto(url(s1));
    await expect(staff.page.getByText('ยังไม่เคยสอบเทียบ')).toBeVisible();
    await snapS('01-empty');

    // 1. unfinished round with 3 points -> the box (no start button)
    const r1 = mkSession(s1.id, now() - 50 * MIN);
    mkPoints(r1, [[now() - 30 * MIN, 25, 25.3], [now() - 20 * MIN, 25, 25.3], [now() - 10 * MIN, 25, 25.3]]);
    await a.goto(url(s1));
    await expect(a.getByTestId('open-session')).toContainText('3/5');
    await snapA('02-unfinished-box');
    await staff.page.goto(url(s1));
    await expect(staff.page.getByText('ยังไม่เสร็จ')).toBeVisible();
    await snapS('02-unfinished-row');

    // 2. continue -> steps 2-4; the next point is allowed (last point 10 min ago); save the 4th -> countdown
    await a.getByRole('button', { name: 'ทำต่อ' }).click();
    await expect(a.getByText('3/5', { exact: true })).toBeVisible();
    await expect(a.getByTestId('sensor-now')).toContainText(/\d+\.\d\d °C/);
    const raw = Number((await a.getByTestId('sensor-now').innerText()).match(/(-?\d+\.\d\d) °C/)[1]);
    await snapA('03-steps-continued');
    await a.getByLabel(REF).fill((raw - 0.3).toFixed(1));
    await a.getByRole('button', { name: 'บันทึกจุด', exact: true }).click();
    await expect(a.getByText('4/5', { exact: true })).toBeVisible();
    await expect(a.getByRole('button', { name: /^บันทึกจุดถัดไปได้ในอีก [45]:\d\d$/ })).toBeDisabled();
    await snapA('04-countdown');
    // a server-side rejection shows the same wording
    const rej = await a.request.post(`/api/calibration/sessions/${r1}/points`, { data: { referenceTemp: raw } });
    expect(rej.status()).toBe(409);

    // 3. discard dialog (hand-made)
    await a.getByRole('button', { name: 'ยกเลิกรอบนี้' }).click();
    await expect(a.getByRole('dialog')).toBeVisible();
    await snapA('05-discard-dialog', { full: false });
    await a.getByRole('dialog').getByRole('button', { name: 'ยกเลิกรอบนี้' }).click();
    await expect(a.getByText('ยกเลิกการสอบเทียบแล้ว')).toBeVisible();

    // 4. an unsteady + too-high result -> both warnings, then the second question
    const r2 = mkSession(s1.id, now() - 3 * HOUR);
    mkPoints(r2, [2.2, 2.9, 2.5, 2.1, 2.9].map((e, i) => [now() - (60 - i * 10) * MIN, 25, 25 + e]));
    await a.goto(url(s1));
    await a.getByRole('button', { name: 'ทำต่อ' }).click();
    await expect(a.getByTestId('apply-warnings')).toContainText('ค่ายังไม่นิ่ง');
    await expect(a.getByTestId('apply-warnings')).toContainText('offset สูงผิดปกติ');
    await snapA('06-warnings');
    await a.getByRole('button', { name: 'นำไปใช้', exact: true }).click();
    await expect(a.getByRole('dialog')).toBeVisible();
    await snapA('07-apply-confirm', { full: false });
    await a.getByRole('dialog').getByRole('button', { name: 'นำไปใช้ต่อ' }).click();
    await expect(a.getByText('นำค่า offset ไปใช้แล้ว')).toBeVisible();
    await snapA('08-applied');

    // 5. reset -> the applied round says when and by whom; one more unfinished round on top
    await a.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' }).click();
    await a.getByRole('dialog').getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ', exact: true }).click();
    await expect(a.getByText('คืนค่าเป็นข้อมูลดิบแล้ว')).toBeVisible();
    // a clean, steady round applied and kept (no reset) + a recent empty unfinished round
    const r3 = mkSession(s1.id, now() - 2 * HOUR, { status: 'applied', offset: -0.31, error: 0.31 });
    mkPoints(r3, [0.3, 0.32, 0.31, 0.33, 0.29].map((e, i) => [now() - (140 - i * 6) * MIN, 25, 25 + e]));
    mkSession(s1.id, now() - 5 * MIN);
    await a.goto(url(s1));
    await expect(a.getByTestId('calibration-history')).toBeVisible();
    await expect(a.getByText(/ถูกคืนค่าแล้ว .+ โดย e2e_admin/)).toBeVisible();
    await snapA('09-history-hidden');
    await a.getByRole('button', { name: /^แสดงรอบที่ยกเลิก/ }).click();
    await snapA('10-history-cancelled-shown');
    await staff.page.goto(url(s1));
    await expect(staff.page.getByTestId('calibration-history')).toBeVisible();
    await staff.page.getByRole('button', { name: /^แสดงรอบที่ยกเลิก/ }).click();
    await snapS('10-history-cancelled-shown');

    // 6. a long history (sensor 2): 14 rounds of every kind
    for (let i = 0; i < 14; i += 1) {
      const kind = i % 3;
      const id = mkSession(s2.id, now() - (i + 2) * 30 * HOUR, { status: kind === 0 ? 'applied' : 'discarded', offset: kind === 0 ? -0.2 - i / 100 : null, error: kind === 0 ? 0.2 + i / 100 : null });
      if (kind !== 2) mkPoints(id, [0, 1, 2, 3, 4].map((k) => [now() - (i + 2) * 30 * HOUR + k * 7 * MIN, 25, 25.2 + ((k + i) % 3) / 20]));
    }
    await a.goto(url(s2));
    await expect(a.getByTestId('calibration-history')).toBeVisible();
    await snapA('11-history-long');
    await staff.page.goto(url(s2));
    await expect(staff.page.getByTestId('calibration-history')).toBeVisible();
    await snapS('11-history-long');

    // 7. old stale + duplicate empty rounds on sensor 3 get cleaned up by the first read; the audit page shows it
    mkSession(s3.id, now() - 30 * HOUR);
    mkSession(s3.id, now() - 4 * HOUR);
    mkSession(s3.id, now() - 1 * HOUR);
    await a.goto(url(s3));
    await expect(a.getByTestId('open-session')).toContainText('0/5');
    await snapA('12-after-cleanup-box');
    await a.goto('/admin/audit');
    await expect(a.getByRole('table')).toContainText('ยกเลิกการสอบเทียบ');
    await snapA('13-audit');

    // 8. other pages that show the sensor's calibration
    await a.goto('/admin/sensors');
    await expect(a.getByText('เซนเซอร์ 1').first()).toBeVisible();
    await snapA('14-sensors-list');
    const room = (await (await a.request.get('/api/rooms')).json()).rooms[0];
    await a.goto(`/admin/rooms/${room.id}`);
    await expect(a.getByText('เซนเซอร์ 1').first()).toBeVisible();
    await snapA('15-centre');

    fs.writeFileSync(path.join(OUT, `hscroll-${sizeName}.txt`), hscroll.join('\n') || 'none');
    expect(hscroll).toEqual([]);
    await admin.ctx.close();
    await staff.ctx.close();
  });
}
