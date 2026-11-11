import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';
import { openDb } from '../../backend/src/core/db.js';

const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const withDb = (fn) => { const db = openDb(DB); try { return fn(db); } finally { db.close(); } };

test.use({ storageState: storageStateFor('admin') });

const NAME = 'E2E ใหม่ยังเงียบ (g4)';
const MAC = 'a4c138e4a001';

// g4-sensors part 1: a sensor added minutes ago that has not sent data yet is "ยังไม่เคยส่งข้อมูล" (light grey), not "ออฟไลน์",
// everywhere its status shows, and it opens no sensor_offline incident while it is inside the grace period.
test('a just-added sensor with no data is "ยังไม่เคยส่งข้อมูล" on the list, the centre page and the overview; no incident opens', async ({ page }) => {
  test.setTimeout(150_000); // waits for one real rules-engine minute
  const rooms = (await (await page.request.get('/api/rooms')).json()).rooms;
  const room = rooms[0];
  const res = await page.request.post('/api/sensors', { data: { name: NAME, mac: MAC, roomId: room.id } });
  expect(res.status()).toBe(201);
  const sensor = (await res.json()).sensor;
  // added 50 min ago: still inside the 60-min grace, but close to its end
  withDb((db) => db.prepare('UPDATE sensors SET added_at = ? WHERE id = ?').run(Date.now() - 50 * 60_000, sensor.id));
  try {
    const latest = (await (await page.request.get(`/api/readings/latest?roomId=${room.id}`)).json()).sensors.find((s) => s.sensorId === sensor.id);
    expect(latest).toMatchObject({ online: false, neverReported: true });

    await page.goto('/admin/sensors');
    const row = page.getByRole('row').filter({ hasText: NAME });
    const badge = row.getByText('ยังไม่เคยส่งข้อมูล');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-tone', 'never');
    await expect(row.getByText('ออฟไลน์')).toHaveCount(0);

    await page.goto(`/admin/rooms/${room.id}`);
    await expect(page.getByTestId(`sensor-row-${sensor.id}`).getByText('ยังไม่เคยส่งข้อมูล')).toBeVisible();

    await page.goto(`/?roomId=${room.id}`);
    await expect(page.getByTestId('status-bar')).toContainText('ยังไม่เคยส่งข้อมูล');

    // the grace period (60 min default) has not passed: once the live engine has evaluated this sensor, there is no incident for it
    await expect.poll(() => withDb((db) => db.prepare("SELECT state FROM rule_state WHERE rule_key = 'sensor_offline' AND target_kind = 'sensor' AND target_id = ?").get(sensor.id)?.state ?? null), { timeout: 90_000, intervals: [2000] })
      .toBe(JSON.stringify({ active: false }));
    const list = await page.request.get('/api/incidents?limit=200'); // no state filter = every state (`state=all` is a page URL value, the API rejects it)
    expect(list.ok()).toBe(true);
    const incidents = (await list.json()).incidents;
    expect(incidents.filter((i) => i.type === 'sensor_offline' && i.target_kind === 'sensor' && i.target_id === sensor.id)).toHaveLength(0);

    // the rule page offers the grace period
    await page.goto('/admin/rules');
    const card = page.getByTestId('rule-card').filter({ hasText: 'เซนเซอร์หยุดส่งข้อมูล' });
    await expect(card.getByLabel('รอเซนเซอร์ใหม่ (นาที)')).toHaveValue('60');
  } finally {
    await page.request.delete(`/api/sensors/${sensor.id}`);
  }
});
