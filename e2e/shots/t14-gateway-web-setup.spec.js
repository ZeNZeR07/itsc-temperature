import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// t14 screenshot check (not part of the normal e2e run): run with
//   SHOTS_DIR=G:\ITSC\_runs\shots\t14-gateway-web-setup npx playwright test -c e2e/screenshots.config.js t14-gateway-web-setup
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\t14-gateway-web-setup`;
const SIZES = [[1280, 800], [390, 844]];
const HERE = path.dirname(fileURLToPath(import.meta.url));
const fakePortSource = fs.readFileSync(path.join(HERE, '../../frontend/src/lib/gatewayInstall/fakePort.js'), 'utf8').replaceAll('export function', 'function');
const withFakeSerial = (opts = '{}') => `${fakePortSource}
  window.__fakePort = createFakeTasmotaPort(${opts});
  Object.defineProperty(navigator, 'serial', { value: createFakeSerial(window.__fakePort), configurable: true });`;

const shot = (page, role, name, w) => page.screenshot({ path: path.join(OUT, `${role}-${name}-${w}.png`), fullPage: true });
const settle = async (page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(700); };

for (const [w, h] of SIZES) {
  test(`t14 shots admin ${w}`, async ({ browser }) => {
    test.setTimeout(240_000);
    fs.mkdirSync(OUT, { recursive: true });
    const ctx = await browser.newContext({ storageState: storageStateFor('admin'), viewport: { width: w, height: h }, locale: 'th-TH' });
    await ctx.addInitScript(withFakeSerial("{ bootMs: 60, wifi: 'bad_password' }"));
    const page = await ctx.newPage();
    const api = (p, opts) => ctx.request.fetch(`${BASE_URL}${p}`, { headers: { Origin: BASE_URL }, ...opts });
    const gws = (await (await api('/api/gateways')).json()).gateways;
    const gw = gws.find((g) => g.topic === 'sim_gw');
    const pending = (await (await api('/api/gateways', { method: 'POST', data: { topic: 'shot_pending_gw', name: 'ห้องแล็บ 2' } })).json()).gateway;

    await page.goto('/admin/gateways'); await settle(page); await shot(page, 'admin', 'gateways-list', w);
    await page.getByRole('button', { name: /^เมนูเพิ่มเติม/ }).first().click(); await shot(page, 'admin', 'gateways-list-menu', w);
    await page.keyboard.press('Escape');

    // install page: install mode (firmware missing on the e2e server), usb mode, filled, failure
    await page.goto('/admin/gateways/install'); await settle(page); await shot(page, 'admin', 'install-install-mode', w);
    // the firmware is not on the e2e server: pretend it is, to see the flash button, and the Thai error when no port is chosen
    await page.route('**/api/gateways/install/info', async (route) => {
      const r = await route.fetch();
      const body = await r.json();
      body.firmware.factoryReady = true;
      await route.fulfill({ response: r, json: body });
    });
    await page.goto('/admin/gateways/install'); await settle(page); await shot(page, 'admin', 'install-flash-ready', w);
    // this page load only: the picker is closed without choosing (a later page.goto gets the working fake port back)
    await page.evaluate(() => { navigator.serial.requestPort = async () => { throw Object.assign(new Error('No port selected by the user.'), { name: 'NotFoundError' }); }; });
    await page.getByRole('button', { name: 'แฟลช Tasmota32-Bluetooth' }).click();
    await page.getByTestId('flash-error').waitFor(); await shot(page, 'admin', 'install-flash-error', w);
    await page.unroute('**/api/gateways/install/info');
    await page.goto('/admin/gateways/install'); await settle(page);
    await page.getByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }).click();
    await shot(page, 'admin', 'install-usb-mode', w);
    await page.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }).click();
    await page.waitForTimeout(300); await shot(page, 'admin', 'install-validation', w);
    await page.getByLabel('Topic ของ gateway').fill('shot_new_gw');
    await page.getByLabel('Wi-Fi (SSID สำหรับอุปกรณ์ IoT)').fill('ITSC-IoT');
    await page.getByLabel('รหัสผ่าน Wi-Fi', { exact: true }).fill('wrong-password-1');
    await page.getByLabel('MQTT broker (IP หรือชื่อ server)').fill('10.1.2.3');
    await page.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }).click();
    await page.waitForTimeout(1500); await shot(page, 'admin', 'install-running', w);
    await page.getByTestId('install-error').waitFor({ timeout: 90_000 });
    await shot(page, 'admin', 'install-failed', w);
    const made = (await (await api('/api/gateways')).json()).gateways.find((g) => g.topic === 'shot_new_gw');
    if (made) await api(`/api/gateways/${made.id}`, { method: 'DELETE' });

    // gateway settings page
    await page.goto(`/admin/gateways/${gw.id}`); await settle(page); await shot(page, 'admin', 'gateway-detail', w);
    await page.getByRole('button', { name: 'รีเฟรชสถานะ' }).click(); await page.waitForTimeout(1200); await shot(page, 'admin', 'gateway-detail-status', w);
    await page.getByTestId('gateway-settings').locator('li').filter({ hasText: 'Wi-Fi' }).getByRole('button', { name: 'เปลี่ยน' }).click();
    await page.waitForTimeout(300); await shot(page, 'admin', 'gateway-detail-wifi-dialog', w);
    await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิก' }).click();
    await page.getByTestId('gateway-settings').locator('li').filter({ hasText: 'รหัสผ่าน MQTT' }).getByRole('button', { name: 'ส่งรหัสใหม่ให้ gateway' }).click();
    await page.waitForTimeout(300); await shot(page, 'admin', 'gateway-detail-mqtt-dialog', w);
    await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิก' }).click();
    await page.getByTestId('gateway-settings').locator('li').filter({ hasText: 'รอบส่งค่า' }).getByRole('button', { name: 'เปลี่ยน' }).click();
    await shot(page, 'admin', 'gateway-detail-edit', w);
    await page.goto(`/admin/gateways/${pending.id}`); await settle(page);
    await page.getByText('ยังไม่เคยเชื่อมต่อระบบ').waitFor();
    await shot(page, 'admin', 'gateway-detail-pending', w);

    // other pages that show a gateway, and the audit log with the new entries
    await api(`/api/gateways/${gw.id}/remote/tele-period`, { method: 'POST', data: { seconds: 60 } });
    for (const [name, url] of [['system', '/admin/system'], ['audit', '/admin/audit'], ['sensors', '/admin/sensors'], ['rules', '/admin/rules'], ['incidents', '/incidents'], ['centre', '/admin/rooms/1']]) {
      await page.goto(url); await settle(page); await shot(page, 'admin', name, w);
    }
    const sensors = (await (await api('/api/sensors')).json()).sensors;
    await page.goto(`/admin/sensors/${sensors[0].id}`); await settle(page); await shot(page, 'admin', 'sensor-detail', w);
    await page.goto('/admin/gateways'); await settle(page); await shot(page, 'admin', 'gateways-list-after', w);
    await api(`/api/gateways/${pending.id}`, { method: 'DELETE' });
    await ctx.close();
  });

  test(`t14 shots staff ${w}`, async ({ browser }) => {
    fs.mkdirSync(OUT, { recursive: true });
    const ctx = await browser.newContext({ storageState: storageStateFor('staff'), viewport: { width: w, height: h }, locale: 'th-TH' });
    const page = await ctx.newPage();
    for (const [name, url] of [['gateways-list', '/admin/gateways'], ['install-forbidden', '/admin/gateways/install'], ['detail-forbidden', '/admin/gateways/1'], ['system', '/admin/system'], ['sensors', '/admin/sensors'], ['incidents', '/incidents'], ['centre', '/admin/rooms/1']]) {
      await page.goto(url); await settle(page); await shot(page, 'staff', name, w);
    }
    const sensors = (await (await ctx.request.get(`${BASE_URL}/api/sensors`)).json()).sensors;
    await page.goto(`/admin/sensors/${sensors[0].id}`); await settle(page); await shot(page, 'staff', 'sensor-detail', w);
    await ctx.close();
  });
}
