import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

const NAME = 'E2E เซนเซอร์พัก';
const GONE = 'E2E เซนเซอร์ลบ';

async function addSensor(page, name, mac, position) {
  const created = await page.request.post('/api/sensors', { data: { name, mac, roomId: 1 } });
  expect(created.status()).toBe(201);
  const { sensor } = await created.json();
  if (position) expect((await page.request.patch(`/api/sensors/${sensor.id}`, { data: position })).status()).toBe(200);
  return sensor;
}

// t12-sensor-lifecycle: "ปิดใช้งานชั่วคราว" keeps the sensor (grey on the plan) and can be undone; "ลบเซนเซอร์" removes it.
test('admin disables a sensor temporarily (it stays on the plan, grey) and re-enables it at the same place', async ({ page }) => {
  const sensor = await addSensor(page, NAME, 'a4c138e2e101', { x_m: 5, y_m: 3 });

  await page.goto('/admin/sensors');
  const row = page.getByRole('row').filter({ hasText: NAME });
  // no explanation text in the row: it is in the confirm dialog
  await expect(row.getByText(/พักเซนเซอร์ที่แบตหมด/)).toHaveCount(0);
  await row.getByRole('button', { name: `เมนูเพิ่มเติม ${NAME}` }).click();
  await page.getByRole('menuitem', { name: 'ปิดใช้ชั่วคราว' }).click();
  await expect(page.getByRole('dialog')).toContainText('สีเทา');
  await expect(page.getByRole('dialog')).toContainText('พักเซนเซอร์ที่แบตหมด');
  await page.getByRole('dialog').getByRole('button', { name: 'ปิดใช้ชั่วคราว' }).click();
  await expect(row.getByText('ปิดใช้ชั่วคราว', { exact: true })).toBeVisible();

  // still on the plan, grey, labelled "ปิดใช้"
  await page.goto('/floorplan?roomId=1');
  const pin = page.getByTestId('sensor-pin').filter({ hasText: NAME });
  await expect(pin).toContainText('ปิดใช้');
  await expect(pin.locator('circle').first()).toHaveAttribute('fill', '#94a3b8');

  // enable again: same room and position
  await page.goto('/admin/sensors');
  await page.getByRole('row').filter({ hasText: NAME }).getByRole('button', { name: `เมนูเพิ่มเติม ${NAME}` }).click();
  await page.getByRole('menuitem', { name: 'เปิดใช้' }).click();
  await expect(page.getByRole('row').filter({ hasText: NAME }).getByText('ปิดใช้ชั่วคราว', { exact: true })).toHaveCount(0);
  const back = (await (await page.request.get('/api/sensors')).json()).sensors.find((s) => s.id === sensor.id);
  expect(back).toMatchObject({ state: 'active', room_id: 1, x_m: 5, y_m: 3 });

  // leave the shared e2e database as we found it (other specs count the sensors on the plan)
  expect((await page.request.delete(`/api/sensors/${sensor.id}`)).status()).toBe(200);
});

test('admin deletes a sensor from its detail page (danger zone) by typing its name and it disappears from the list', async ({ page }) => {
  await addSensor(page, GONE, 'a4c138e2e102');
  await page.goto('/admin/sensors');
  const row = page.getByRole('row').filter({ hasText: GONE });
  // the list has no delete button
  await expect(row.getByRole('button', { name: /ลบเซนเซอร์/ })).toHaveCount(0);
  await row.getByRole('link', { name: GONE, exact: true }).click();
  const zone = page.getByRole('region', { name: 'โซนอันตราย' });
  await zone.getByRole('button', { name: `ลบเซนเซอร์ ${GONE}` }).click();
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'ยืนยันลบเซนเซอร์' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('พิมพ์ชื่อเซนเซอร์เพื่อยืนยัน').fill(GONE.slice(0, -1));
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('พิมพ์ชื่อเซนเซอร์เพื่อยืนยัน').fill(GONE);
  await confirm.click();
  await expect(page.getByRole('row').filter({ hasText: GONE })).toHaveCount(0);
  const all = (await (await page.request.get('/api/sensors')).json()).sensors;
  expect(all.map((s) => s.name)).not.toContain(GONE);
});
