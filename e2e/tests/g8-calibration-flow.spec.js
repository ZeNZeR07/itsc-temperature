import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';
import { openDb } from '../../backend/src/core/db.js';

const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const withDb = (fn) => { const db = openDb(DB); try { return fn(db); } finally { db.close(); } };
const MIN = 60_000;
const HOUR = 60 * MIN;

// g8-calibration-flow: one visible unfinished round + automatic clean-up of empty old ones, a warning before applying an
// unsteady result, and a history that says who / how many points / how steady / what came of it. Times are "faked" by writing
// rows with old timestamps straight into the e2e database (the server clock is real).
test.describe.configure({ mode: 'serial' });

let sensor;
test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: storageStateFor('admin') });
  const sensors = (await (await ctx.request.get('/api/sensors')).json()).sensors;
  sensor = sensors.find((s) => s.name === 'เซนเซอร์ 2');
  await ctx.close();
});

const insertSession = (startedAt) => withDb((db) => Number(db.prepare('INSERT INTO calibration_sessions(sensor_id, started_by, started_at) VALUES (?, NULL, ?)').run(sensor.id, startedAt).lastInsertRowid));
const statusOf = (id) => withDb((db) => db.prepare('SELECT status FROM calibration_sessions WHERE id = ?').get(id).status);
const listUrl = () => `/api/calibration/sessions?sensorId=${sensor.id}`;

test.describe('admin', () => {
  test.use({ storageState: storageStateFor('admin'), viewport: { width: 1280, height: 800 } });

  test('empty rounds older than 24 h and old duplicates are cleaned up (with audit); a round with points is never touched', async ({ page }) => {
    const stale = insertSession(Date.now() - 26 * HOUR);
    await page.request.get(listUrl()); // any calibration read runs the clean-up
    expect(statusOf(stale)).toBe('discarded');
    const audit = withDb((db) => JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'calibration.discard' ORDER BY id DESC LIMIT 1").get().detail));
    expect(audit).toMatchObject({ sessionId: stale, reason: 'auto: ว่างเกิน 24 ชม.' });

    const withPoints = insertSession(Date.now() - 50 * HOUR); // old, but it has a point: never auto-discarded
    withDb((db) => db.prepare('INSERT INTO calibration_points(session_id, at, reference_temp, sensor_temp) VALUES (?, ?, 25, 25.4)').run(withPoints, Date.now() - 50 * HOUR));
    const dupOld = insertSession(Date.now() - 3 * HOUR);
    const newest = insertSession(Date.now() - 2 * HOUR);
    await page.request.get(listUrl());
    expect(statusOf(dupOld)).toBe('discarded');
    expect(statusOf(newest)).toBe('open');
    expect(statusOf(withPoints)).toBe('open');
    // tidy up for the next test: leave exactly one empty open round
    withDb((db) => db.prepare("UPDATE calibration_sessions SET status = 'discarded' WHERE id = ?").run(withPoints));
  });

  test('a point cannot be back-dated (the server refuses `at`); the audit page names the sensor, not "sensorId: 3"', async ({ page }) => {
    const id = insertSession(Date.now() - HOUR);
    const r = await page.request.post(`/api/calibration/sessions/${id}/points`, { data: { referenceTemp: 25, at: Date.now() - 3 * HOUR } });
    expect(r.status()).toBe(400);
    withDb((db) => db.prepare("UPDATE calibration_sessions SET status = 'discarded' WHERE id = ?").run(id));
    await page.request.get(listUrl());
    await page.goto('/admin/audit');
    const row = page.getByRole('row').filter({ hasText: 'ยกเลิกการสอบเทียบ' }).first();
    await expect(row).toBeVisible();
    await expect(row).not.toContainText('sensorId');
  });

  test('unfinished-round box: cancel it, start fresh, an unsteady result warns before applying', async ({ page }) => {
    await page.goto(`/admin/sensors/${sensor.id}?tab=calibration`);
    const box = page.getByTestId('open-session');
    await expect(box).toContainText(/มีรอบที่ยังไม่เสร็จ — เริ่ม .+ · บันทึกแล้ว 0\/5 จุด/);
    await expect(page.getByRole('button', { name: 'เริ่มสอบเทียบ' })).toHaveCount(0);

    await box.getByRole('button', { name: 'ยกเลิกรอบนี้' }).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('ยกเลิกรอบนี้?');
    await dlg.getByRole('button', { name: 'ยกเลิกรอบนี้' }).click();
    await expect(page.getByTestId('open-session')).toHaveCount(0);

    await page.getByRole('button', { name: 'เริ่มสอบเทียบ' }).click();
    await expect(page.getByText('0/5', { exact: true })).toBeVisible();
    const sessionId = (await (await page.request.get(listUrl())).json()).sessions.find((s) => s.status === 'open').id;
    // 5 points 10 min apart whose errors swing from +0.2 to +0.6 (spread 0.4 > 0.3)
    withDb((db) => {
      const ins = db.prepare('INSERT INTO calibration_points(session_id, at, reference_temp, sensor_temp) VALUES (?, ?, 25, ?)');
      [0.2, 0.6, 0.4, 0.2, 0.6].forEach((e, i) => ins.run(sessionId, Date.now() - (5 - i) * 10 * MIN, 25 + e));
    });
    await page.reload();
    await page.getByRole('button', { name: 'ทำต่อ' }).click();
    await expect(page.getByText('5/5', { exact: true })).toBeVisible();
    await expect(page.getByTestId('apply-warnings')).toContainText('ค่ายังไม่นิ่ง — วางเครื่องวัดให้ติดเซนเซอร์แล้วรอเพิ่ม');
    await expect(page.getByTestId('apply-warnings')).not.toContainText('offset สูงผิดปกติ');

    await page.getByRole('button', { name: 'นำไปใช้', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('ค่ายังไม่นิ่ง');
    await page.getByRole('dialog').getByRole('button', { name: 'กลับไปตรวจ' }).click();
    const after = (await (await page.request.get('/api/sensors')).json()).sensors.find((s) => s.id === sensor.id);
    expect(after.offset_c).toBe(0); // nothing applied

    // cancel the round: it moves behind the "แสดงรอบที่ยกเลิก" link of the history
    await page.getByRole('button', { name: 'ยกเลิกรอบนี้' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิกรอบนี้' }).click();
    await expect(page.getByText('ยกเลิกการสอบเทียบแล้ว')).toBeVisible();
  });

  test('history: who, points / time, swing, result; cancelled rounds hidden behind a link', async ({ page }) => {
    await page.goto(`/admin/sensors/${sensor.id}?tab=calibration`);
    await expect(page.getByRole('button', { name: /^แสดงรอบที่ยกเลิก \(\d+\)$/ })).toBeVisible();
    await expect(page.getByTestId('calibration-history')).toHaveCount(0); // only cancelled rounds exist
    await page.getByRole('button', { name: /^แสดงรอบที่ยกเลิก/ }).click();
    const table = page.getByTestId('calibration-history');
    await expect(table.getByRole('columnheader')).toHaveText(['เริ่มเมื่อ', 'ผู้ทำ', 'จุด / ช่วงเวลา', 'offset', 'ค่าแกว่ง', 'ผล']);
    await expect(table.getByText('5 จุด · 40 นาที')).toBeVisible();
    await expect(table.getByText('±0.20 °C')).toBeVisible();
    await expect(table.getByText('e2e_admin').first()).toBeVisible();
  });
});

test.describe('staff', () => {
  test.use({ storageState: storageStateFor('staff'), viewport: { width: 1280, height: 800 } });

  test('read-only: sees the history but no wizard, no box, no start', async ({ page }) => {
    await page.goto(`/admin/sensors/${sensor.id}?tab=calibration`);
    await expect(page.getByRole('heading', { name: 'ประวัติการสอบเทียบ' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^แสดงรอบที่ยกเลิก/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'เริ่มสอบเทียบ' })).toHaveCount(0);
    await expect(page.getByTestId('open-session')).toHaveCount(0);
  });
});
