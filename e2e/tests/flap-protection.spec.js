import { test, expect } from '@playwright/test';
import { startSimulator } from '../../simulator/src/index.js';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

const TOPIC = 'e2e_flap_gw';
const BROKER = 'mqtt://127.0.0.1:1884'; // the e2e broker (username/password + ACL on, see global-setup.js)

// t21-flap-protection: a gateway that drops and reconnects several times a second (simulator --flap-ms) must not flood the incidents page
// or the Telegram queue.
test('a flapping gateway opens no incident and queues no Telegram message', async ({ page }) => {
  const created = await page.request.post('/api/gateways', { data: { topic: TOPIC, name: 'Gateway หลุดสลับ' } });
  expect(created.status()).toBe(201);
  const { gateway } = await created.json();
  const secret = await (await page.request.post(`/api/gateways/${gateway.id}/mqtt-password`, { data: {} })).json();
  const pendingBefore = (await (await page.request.get('/api/notifier/settings')).json()).pending;

  const sim = await startSimulator({ url: BROKER, gateway: TOPIC, username: secret.username, password: secret.password, scenario: 'normal', interval: 60, flapMs: 250 });
  try {
    // it really is flapping: the backend keeps seeing LWT messages (last_seen moves) while the gateway toggles ~25 times
    await page.waitForTimeout(7000);
    const gws = await (await page.request.get('/api/gateways')).json();
    expect(JSON.stringify(gws)).toContain(TOPIC);

    const list = await (await page.request.get('/api/incidents?type=gateway_offline&limit=200')).json();
    expect(list.incidents.filter((i) => i.target?.topic === TOPIC || i.target?.name === 'Gateway หลุดสลับ')).toHaveLength(0);
    const pendingAfter = (await (await page.request.get('/api/notifier/settings')).json()).pending;
    expect(pendingAfter).toBe(pendingBefore);

    await page.goto('/incidents?type=gateway_offline&state=all');
    await expect(page.getByRole('heading', { name: 'เหตุการณ์' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Gateway หลุดสลับ');
  } finally {
    await sim.stop();
    await page.request.delete(`/api/gateways/${gateway.id}`);
  }
});

test('the rules page lets an admin edit the flap-protection values of the gateway rule', async ({ page }) => {
  await page.goto('/admin/rules');
  const card = page.getByTestId('rule-card').filter({ hasText: 'Gateway ขาดการเชื่อมต่อ' });
  const grace = card.getByLabel('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)');
  await card.getByText('ขั้นสูง').click(); // g5: the timing extras are folded under "ขั้นสูง ▸"
  await expect(grace).toHaveValue('120');
  await expect(card.getByLabel('หลุดซ้ำภายใน (นาที)')).toHaveValue('10');
  await expect(card.getByLabel('ส่ง Telegram ไม่ถี่กว่าทุก (นาที)')).toHaveValue('10');
  await grace.fill('150');
  await card.getByRole('button', { name: 'บันทึก' }).click();
  await expect(page.getByText('บันทึกกฎ “Gateway ขาดการเชื่อมต่อ” แล้ว')).toBeVisible();
  await page.reload();
  await card.getByText('ขั้นสูง').click();
  await expect(card.getByLabel('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)')).toHaveValue('150');
  await expect(card.getByTestId('rule-summary')).toContainText('ออฟไลน์ต่อเนื่องอีก 2 นาที 30 วินาที'); // thresholds keep their seconds
  // put the default back for the other specs
  await card.getByLabel('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)').fill('120');
  await card.getByRole('button', { name: 'บันทึก' }).click();
  await expect(card.getByText('มีการแก้ไขที่ยังไม่บันทึก')).toHaveCount(0); // saved: no unsaved edits left
  await expect(card.getByRole('button', { name: 'บันทึก' })).not.toHaveClass(/bg-sky-600/);
});
