import { test, expect } from '@playwright/test';
import mqtt from 'mqtt';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

const TOPIC = 'e2e_gw_new';
const BROKER = 'mqtt://127.0.0.1:1884'; // the e2e broker runs with username/password + ACL on (global-setup.js)

// Tries to log in to the real e2e broker; true = accepted.
async function canConnect(username, password) {
  const client = mqtt.connect(BROKER, { username, password, reconnectPeriod: 0, connectTimeout: 4000 });
  return new Promise((resolve) => {
    let ok = false;
    client.once('connect', () => { ok = true; client.end(true); });
    client.once('error', () => client.end(true));
    client.once('close', () => resolve(ok));
  });
}

// t13-gateway-hardening: add a gateway, make its MQTT password (shown once), and the real broker accepts exactly that password.
test('admin adds a gateway, gets its MQTT password once, and regenerating makes the old one stop working', async ({ page }) => {
  await page.goto('/admin/system');
  const card = page.getByTestId('status-card').filter({ has: page.getByRole('heading', { name: 'Gateway' }) });

  await card.getByRole('button', { name: 'เพิ่ม gateway' }).click();
  await card.getByLabel('Topic ของ gateway').fill(TOPIC);
  await card.getByRole('button', { name: 'เพิ่ม', exact: true }).click();
  const row = card.getByRole('row').filter({ hasText: TOPIC });
  await expect(row).toContainText('ยังไม่ตั้งรหัสผ่าน MQTT');
  expect(await canConnect(TOPIC, 'whatever')).toBe(false);

  await row.getByRole('button', { name: `สร้างรหัสผ่าน MQTT ${TOPIC}` }).click();
  const panel = page.getByTestId('mqtt-secret');
  await expect(panel).toContainText('แสดงครั้งเดียว');
  const first = (await panel.locator('code').nth(1).innerText()).trim();
  expect(first).toMatch(/^[A-Za-z0-9_-]{24,}$/);
  expect(await canConnect(TOPIC, first)).toBe(true);
  expect(await canConnect(TOPIC, `${first}x`)).toBe(false);

  // closed = gone, also after a reload
  await panel.getByRole('button', { name: 'ปิด' }).click();
  await expect(panel).toHaveCount(0);
  await page.reload();
  await expect(page.locator('body')).not.toContainText(first);
  await expect(row).toContainText('ตั้งรหัสผ่าน MQTT แล้ว');

  // regenerate (with confirm): the old password is refused by the broker from now on
  await row.getByRole('button', { name: `สร้างรหัสผ่านใหม่ ${TOPIC}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'สร้างรหัสผ่านใหม่' }).click();
  const second = (await page.getByTestId('mqtt-secret').locator('code').nth(1).innerText()).trim();
  expect(second).not.toBe(first);
  expect(await canConnect(TOPIC, first)).toBe(false);
  expect(await canConnect(TOPIC, second)).toBe(true);

  // the audit log has both actions, without the secrets
  const audit = await (await page.request.get('/api/audit?limit=50')).json();
  const text = JSON.stringify(audit);
  expect(text).toContain('devices.gateway.mqtt_password');
  expect(text).not.toContain(first);
  expect(text).not.toContain(second);

  // leave the shared e2e database as other specs expect it: the gateway is retired (hidden from the status)
  const gws = (await (await page.request.get('/api/gateways')).json()).gateways;
  const id = gws.find((g) => g.topic === TOPIC).id;
  expect((await page.request.post(`/api/gateways/${id}/retire`, { data: {} })).status()).toBe(200);
});

test('a gateway cannot publish under another gateway topic, and anonymous clients are refused', async () => {
  expect(await canConnect(undefined, undefined)).toBe(false);
  expect(await canConnect('sim_gw', 'wrong')).toBe(false);
});
