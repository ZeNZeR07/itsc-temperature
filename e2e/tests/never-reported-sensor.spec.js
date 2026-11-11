import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

const NAME = 'E2E ใหม่ยังเงียบ (g4)';
const MAC = 'a4c138e4a001';

// g4-sensors part 1: a sensor added minutes ago that has not sent data yet is "ยังไม่เคยส่งข้อมูล" (light grey), not "ออฟไลน์",
// everywhere its status shows, and it opens no sensor_offline incident while it is inside the grace period.
test('a just-added sensor with no data is "ยังไม่เคยส่งข้อมูล" on the list, the centre page and the overview; no incident opens', async ({ page }) => {
  const rooms = (await (await page.request.get('/api/rooms')).json()).rooms;
  const room = rooms[0];
  const res = await page.request.post('/api/sensors', { data: { name: NAME, mac: MAC, roomId: room.id } });
  expect(res.status()).toBe(201);
  const sensor = (await res.json()).sensor;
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

    // the grace period (60 min default) has not passed: no incident for it
    const incidents = (await (await page.request.get('/api/incidents?state=all&limit=200')).json()).incidents ?? [];
    expect(incidents.filter((i) => i.type === 'sensor_offline' && i.target_kind === 'sensor' && i.target_id === sensor.id)).toHaveLength(0);

    // the rule page offers the grace period
    await page.goto('/admin/rules');
    const card = page.getByTestId('rule-card').filter({ hasText: 'เซนเซอร์หยุดส่งข้อมูล' });
    await expect(card.getByLabel('เซนเซอร์ใหม่ที่ยังไม่เคยส่งข้อมูล รอก่อนแจ้ง (นาที)')).toHaveValue('60');
  } finally {
    await page.request.delete(`/api/sensors/${sensor.id}`);
  }
});
