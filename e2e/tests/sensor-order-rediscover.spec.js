import { test, expect } from '@playwright/test';
import mqtt from 'mqtt';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

const BROKER = 'mqtt://127.0.0.1:1884'; // the e2e broker (username/password + ACL on, see global-setup.js)
const TOPIC = 'e2e_t22_gw';
const MAC_A = 'a4c138e22a01';
const MAC_B = 'a4c138e22a02';
const NAME_A = 'E2E เอ (t22)';
const NAME_B = 'E2E บี (t22)';

// t22-sensor-order-rediscover: lists show sensors in the order they were added; a deleted sensor that a gateway hears again
// shows up under "พบเซนเซอร์ใหม่" like a first discovery and, once added again, goes to the END of the list.
test('add A, add B, delete A; the gateway keeps sending A -> A is a new discovery -> add it again (wipe the old history) -> listed after B', async ({ page }) => {
  const gwRes = await page.request.post('/api/gateways', { data: { topic: TOPIC, name: 'Gateway t22' } });
  expect(gwRes.status()).toBe(201);
  const { gateway } = await gwRes.json();
  const secret = await (await page.request.post(`/api/gateways/${gateway.id}/mqtt-password`, { data: {} })).json();
  const gw = await mqtt.connectAsync(BROKER, { username: secret.username, password: secret.password });
  let n = 0;
  const send = async (mac) => {
    n += 1;
    const msg = { Time: new Date().toISOString().slice(0, 19), MI_X: { mac, Temperature: 23 + (n % 50) / 10, Humidity: 50, Battery: 90, RSSI: -66 } };
    await gw.publishAsync(`tele/${TOPIC}/SENSOR`, JSON.stringify(msg), { qos: 1 });
  };
  const sensors = async () => (await (await page.request.get('/api/sensors')).json()).sensors;
  const byMac = async (mac) => (await sensors()).find((s) => s.mac === mac);
  const rowNames = async () => page.getByTestId(/^sensor-row-/).evaluateAll((rows) => rows.map((r) => r.querySelector('td a')?.textContent));

  try {
    // A is added first, then B (both without a centre, so the dashboard and plan specs do not see them)
    const a = (await (await page.request.post('/api/sensors', { data: { name: NAME_A, mac: MAC_A } })).json()).sensor;
    await page.waitForTimeout(20);
    await page.request.post('/api/sensors', { data: { name: NAME_B, mac: MAC_B } });
    // the gateway has heard A: it has history now
    for (let i = 0; i < 3; i += 1) { await send(MAC_A); await page.waitForTimeout(150); }

    await page.goto('/admin/sensors');
    await expect.poll(rowNames).toEqual(expect.arrayContaining([NAME_A, NAME_B]));
    const order = (await rowNames()).filter((x) => x === NAME_A || x === NAME_B);
    expect(order).toEqual([NAME_A, NAME_B]);

    // delete A (it has data, so it is only hidden)
    await page.request.delete(`/api/sensors/${a.id}`);
    await page.reload();
    await expect(page.getByRole('row').filter({ hasText: NAME_A })).toHaveCount(0);

    // the gateway keeps sending A -> it is a "new" sensor again, like a first discovery
    for (let i = 0; i < 3; i += 1) { await send(MAC_A); await page.waitForTimeout(150); }
    await expect.poll(async () => (await byMac(MAC_A))?.registered).toBe(0);
    await page.reload();
    const found = page.getByRole('region', { name: 'พบเซนเซอร์ใหม่' });
    await expect(found).toContainText('a4:c1:38:e2:2a:01');
    await expect(found).not.toContainText('เคยลบ');

    // add it again from that list: the old history is offered (off by default); wipe it
    await found.getByRole('button', { name: 'เพิ่มเข้าระบบ a4:c1:38:e2:2a:01' }).click();
    const form = page.getByRole('form', { name: 'เพิ่มเซนเซอร์' });
    const wipe = form.getByLabel(/ล้างประวัติเดิมของเซนเซอร์นี้/);
    await expect(wipe).toBeVisible();
    await expect(wipe).not.toBeChecked();
    await wipe.check();
    await form.getByLabel('ชื่อเซนเซอร์').fill(NAME_A);
    await form.getByRole('button', { name: 'บันทึกเซนเซอร์' }).click();
    await expect(page.getByText('สอบเทียบตอนนี้หรือไม่?')).toBeVisible();

    // history wiped (audited with counts) and A now comes AFTER B
    const audit = await (await page.request.get('/api/audit?action=devices.sensor.wipe_history&limit=5')).json();
    expect(audit.entries[0].detail).toMatchObject({ mac: MAC_A, rawRows: expect.any(Number) });
    await page.goto('/admin/sensors');
    await expect.poll(async () => (await rowNames()).filter((x) => x === NAME_A || x === NAME_B)).toEqual([NAME_B, NAME_A]);
    // every other list uses the same order
    const api = (await sensors()).filter((s) => s.mac === MAC_A || s.mac === MAC_B).map((s) => s.name);
    expect(api).toEqual([NAME_B, NAME_A]);
  } finally {
    await gw.endAsync();
    for (const mac of [MAC_A, MAC_B]) {
      const s = await byMac(mac);
      if (s) await page.request.delete(`/api/sensors/${s.id}`);
    }
    await page.request.delete(`/api/gateways/${gateway.id}`);
  }
});
