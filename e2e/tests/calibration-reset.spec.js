import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { storageStateFor } from '../support.js';
import { openDb } from '../../backend/src/core/db.js';

const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const withDb = (fn) => { const db = openDb(DB); try { return fn(db); } finally { db.close(); } };

// g2-calibration: the reference field says what to type, a difference typed by mistake is flagged, the offset can be
// previewed, applied and undone ("คืนค่าเป็นข้อมูลดิบ"), and starting twice does not pile up sessions.
test.use({ storageState: storageStateFor('admin'), viewport: { width: 1280, height: 800 } });

const REF = 'อุณหภูมิจากเครื่องวัดอ้างอิง (°C)';

test('calibrate, preview, apply, then reset to raw — one open session only', async ({ page }) => {
  const sensors = (await (await page.request.get('/api/sensors')).json()).sensors;
  const sensor = sensors.find((s) => s.name === 'เซนเซอร์ 3');
  await page.goto(`/admin/sensors/${sensor.id}?tab=calibration`);

  await expect(page.getByText('offset ปัจจุบัน: 0.00 °C')).toBeVisible();
  await expect(page.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' })).toHaveCount(0);

  await page.getByRole('button', { name: 'เริ่มสอบเทียบ' }).click();
  await expect(page.getByText('0/5')).toBeVisible();
  const now = page.getByTestId('sensor-now');
  await expect(now).toContainText(/\d+\.\d\d °C/);
  const raw = Number((await now.innerText()).match(/(-?\d+\.\d\d) °C/)[1]);

  // a difference typed by mistake -> yellow warning, still allowed
  await page.getByLabel(REF).fill('-0.3');
  await expect(page.getByText(/ค่าห่างจากเซนเซอร์เกิน 5 °C/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'บันทึกจุด' })).toBeEnabled();

  // the simulator reads the same value every time; the reference thermometer says 0.4 lower -> offset about +0.4.
  // Points must be >= 5 min apart (the server enforces it), so 4 earlier points are put straight into the database
  // (10 min apart, ending 10 min ago) and the page is reopened: the unfinished-round box shows 4/5 and "ทำต่อ" continues it.
  const reference = (raw - 0.4).toFixed(1);
  const sessionId = (await (await page.request.get(`/api/calibration/sessions?sensorId=${sensor.id}`)).json()).sessions.find((x) => x.status === 'open').id;
  withDb((db) => {
    const ins = db.prepare('INSERT INTO calibration_points(session_id, at, reference_temp, sensor_temp) VALUES (?, ?, ?, ?)');
    for (let i = 4; i >= 1; i -= 1) ins.run(sessionId, Date.now() - i * 10 * 60_000, Number(reference), raw);
  });
  await page.reload();
  await expect(page.getByTestId('open-session')).toContainText('บันทึกแล้ว 4/5 จุด');
  await expect(page.getByRole('button', { name: 'เริ่มสอบเทียบ' })).toHaveCount(0); // one round at a time
  await page.getByRole('button', { name: 'ทำต่อ' }).click();
  await expect(page.getByText('4/5', { exact: true })).toBeVisible();
  await page.getByLabel(REF).fill(reference);
  await expect(page.getByText(/ค่าห่างจากเซนเซอร์เกิน 5 °C/)).toHaveCount(0);
  await page.getByRole('button', { name: 'บันทึกจุด', exact: true }).click();
  await expect(page.getByText('5/5', { exact: true })).toBeVisible();
  // the next point is locked for 5 minutes, with a countdown on the button
  await expect(page.getByRole('button', { name: /^บันทึกจุดถัดไปได้ในอีก [45]:\d\d$/ })).toBeDisabled();
  const tooSoon = await page.request.post(`/api/calibration/sessions/${sessionId}/points`, { data: { referenceTemp: Number(reference) } });
  expect(tooSoon.status()).toBe(409);
  expect((await tooSoon.json()).error).toBe('too_soon');
  await expect(page.getByTestId('offset-preview')).toContainText(/ระบบจะ(บวก|ลบ) \d+\.\d\d °C ให้ทุกค่าใหม่ของเซนเซอร์/);
  await expect(page.getByText(/บันทึกจุดที่ \d แล้ว/)).toHaveCount(0); // no toast per point

  // a second "start" would reuse this session (checked through the API: still one open session)
  const startAgain = await page.request.post('/api/calibration/sessions', { data: { sensorId: sensor.id } });
  expect(startAgain.status()).toBe(200);
  const open = (await (await page.request.get(`/api/calibration/sessions?sensorId=${sensor.id}`)).json()).sessions.filter((s) => s.status === 'open');
  expect(open).toHaveLength(1);

  await page.getByRole('button', { name: 'นำไปใช้' }).click();
  await expect(page.getByText('นำค่า offset ไปใช้แล้ว')).toBeVisible();
  await expect(page.getByText('offset ปัจจุบัน: 0.00 °C')).toHaveCount(0);
  const reset = page.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' });
  await expect(reset).toBeVisible();

  // the sensor list shows the same wording
  await page.goto('/admin/sensors');
  await expect(page.getByTestId('calibration-cell').filter({ hasText: /^offset [+-]?\d+\.\d\d °C$/ })).toHaveCount(1);

  // undo
  await page.goto(`/admin/sensors/${sensor.id}?tab=calibration`);
  await page.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('ไม่ถูกคำนวณใหม่');
  await expect(dialog.getByRole('button', { name: 'ยกเลิก', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ', exact: true }).click();
  await expect(page.getByText('offset ปัจจุบัน: 0.00 °C')).toBeVisible();
  await expect(page.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' })).toHaveCount(0);
  const after = (await (await page.request.get('/api/sensors')).json()).sensors.find((s) => s.id === sensor.id);
  expect(after).toMatchObject({ offset_c: 0, calibrated_at: null });

  // the history keeps the applied round but says it was reset
  await page.goto(`/admin/sensors/${sensor.id}?tab=calibration`);
  await expect(page.getByText(/ถูกคืนค่าแล้ว .+ โดย e2e_admin/)).toHaveCount(1);

  // the audit page has a Thai label for it
  await page.goto('/admin/audit');
  await expect(page.getByRole('table')).toContainText('คืนค่าเซนเซอร์เป็นข้อมูลดิบ (offset 0)');
});
