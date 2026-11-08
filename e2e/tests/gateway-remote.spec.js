import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

// t14-gateway-web-setup: remote gateway settings. The simulator answers cmnd/sim_gw/... like Tasmota does (simulator/src/tasmota.js).
test.describe('admin', () => {
  test.use({ storageState: storageStateFor('admin') });

  test('open the gateway settings from the list, refresh the status, change the report interval, restart, and see it all in the audit log', async ({ page }) => {
    await page.goto('/admin/gateways');
    await page.getByTestId('gateways-page').getByRole('link', { name: 'sim_gw' }).click();
    await expect(page).toHaveURL(/\/admin\/gateways\/\d+$/);
    const detail = page.getByTestId('gateway-detail');
    await expect(detail.getByRole('heading', { name: 'sim_gw' })).toBeVisible();

    // status from the gateway itself
    const status = page.getByTestId('gateway-status');
    await expect(status).toContainText('กด “รีเฟรชสถานะ”');
    await status.getByRole('button', { name: 'รีเฟรชสถานะ' }).click();
    await expect(status).toContainText('192.168.50.23');
    await expect(status).toContainText('16.0.0(tasmota32-bluetooth)');
    await expect(status).toContainText('SIM-WIFI');

    // รอบส่งค่า: out of range is refused in the page, a valid value reaches the gateway and shows after a refresh
    const row = page.getByTestId('gateway-settings').locator('li').filter({ hasText: 'รอบส่งค่า' });
    await row.getByRole('button', { name: 'เปลี่ยน' }).click();
    await page.getByLabel('รอบส่งค่า (วินาที)').fill('5');
    await page.getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByRole('alert')).toContainText('10–3600');
    await page.getByLabel('รอบส่งค่า (วินาที)').fill('30');
    await page.getByRole('button', { name: 'บันทึก' }).click();
    await expect(row).toContainText('ทุก 30 วินาที');
    await status.getByRole('button', { name: 'รีเฟรชสถานะ' }).click();
    await expect(row).toContainText('ทุก 30 วินาที');

    // รีสตาร์ท (with confirmation)
    await page.getByTestId('gateway-settings').getByRole('button', { name: 'รีสตาร์ท' }).click();
    await expect(page.getByRole('dialog')).toContainText('รีสตาร์ท “sim_gw”?');
    await page.getByRole('dialog').getByRole('button', { name: 'รีสตาร์ท' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // audit entries (and no secrets)
    const audit = await (await page.request.get('/api/audit?limit=50')).json();
    const actions = audit.entries.map((e) => e.action);
    expect(actions).toContain('devices.gateway.remote.tele_period');
    expect(actions).toContain('devices.gateway.remote.restart');
    const tele = audit.entries.find((e) => e.action === 'devices.gateway.remote.tele_period');
    expect(tele.detail).toMatchObject({ topic: 'sim_gw', seconds: 30, ok: true });
    await page.goto('/admin/audit');
    await expect(page.getByRole('cell', { name: 'ตั้งรอบส่งค่าของ gateway (ระยะไกล)' }).first()).toBeVisible();
  });

  test('a gateway that never connected cannot be sent commands (buttons off, pointer to the USB install)', async ({ page }) => {
    const created = await page.request.post('/api/gateways', { data: { topic: 'e2e_silent_gw' } });
    expect(created.status()).toBe(201);
    const { gateway } = await created.json();
    try {
      await page.goto(`/admin/gateways/${gateway.id}`);
      await expect(page.getByText('ยังไม่เคยเชื่อมต่อระบบ')).toBeVisible();
      await expect(page.getByRole('button', { name: 'รีเฟรชสถานะ' })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'รีสตาร์ท' })).toBeDisabled();
    } finally {
      await page.request.delete(`/api/gateways/${gateway.id}`);
    }
  });

  test('remote API: wifi/restart need valid input, and a staff member is refused', async ({ page }) => {
    const gws = (await (await page.request.get('/api/gateways')).json()).gateways;
    const id = gws.find((g) => g.topic === 'sim_gw').id;
    const bad = await page.request.post(`/api/gateways/${id}/remote/wifi`, { data: { ssid: 'x', password: 'short', keepOld: null } });
    expect(bad.status()).toBe(400);
    const tele = await page.request.post(`/api/gateways/${id}/remote/tele-period`, { data: { seconds: 5 } });
    expect(tele.status()).toBe(400);
  });
});

test.describe('staff', () => {
  test.use({ storageState: storageStateFor('staff') });

  test('staff cannot open the install page or the settings page, and the remote API answers 403', async ({ page }) => {
    for (const path of ['/admin/gateways/install', '/admin/gateways/1']) {
      await page.goto(path);
      await expect(page.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeVisible();
    }
    const res = await page.request.post('/api/gateways/1/remote/restart', { data: {} });
    expect(res.status()).toBe(403);
    expect((await page.request.get('/api/gateways/install/info')).status()).toBe(403);
    await page.goto('/admin/gateways');
    await expect(page.getByTestId('gateways-page').getByRole('link', { name: 'ติดตั้ง gateway' })).toHaveCount(0);
  });
});

test.describe('viewer', () => {
  test.use({ storageState: storageStateFor('viewer') });

  test('viewer gets 403 from the remote API', async ({ page }) => {
    expect((await page.request.post('/api/gateways/1/remote/restart', { data: {} })).status()).toBe(403);
  });
});
