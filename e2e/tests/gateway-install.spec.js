import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mqtt from 'mqtt';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BROKER = 'mqtt://127.0.0.1:1884'; // e2e broker with username/password + ACL (global-setup.js)
const TOPIC = 'e2e_usb_gw';
const WIFI_PASSWORD = 'e2e-iot-wifi-secret-42';
const NEW_MAC = 'a4c138e2e777';

// The page talks to a fake ESP32 (the same fake the unit tests use), injected as navigator.serial before the page loads.
const fakePortSource = fs
  .readFileSync(path.join(HERE, '../../frontend/src/lib/gatewayInstall/fakePort.js'), 'utf8')
  .replaceAll('export function', 'function');
const withFakeSerial = (opts = '{}') => `${fakePortSource}
  window.__fakePort = createFakeTasmotaPort(${opts});
  Object.defineProperty(navigator, 'serial', { value: createFakeSerial(window.__fakePort), configurable: true });`;

// t14-gateway-web-setup: "ตั้งค่าใหม่ผ่าน USB" end to end with a mocked Web Serial. Real flashing needs a real ESP32 and is checked by hand.
test('USB setup: the page sends WiFi + MQTT settings to the (fake) board, then sees the real gateway come online on the broker with a new sensor', async ({ page }) => {
  await page.addInitScript(withFakeSerial('{ bootMs: 60 }'));
  await page.goto('/admin/gateways/install');
  await page.getByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }).click();
  await expect(page.getByTestId('install-flash')).toHaveCount(0);

  await page.getByLabel('Topic ของ gateway').fill(TOPIC);
  await page.getByLabel('ชื่อเรียก (ไม่บังคับ)').fill('E2E ติดตั้งผ่าน USB');
  await page.getByLabel('Wi-Fi (SSID สำหรับอุปกรณ์ IoT)').fill('ITSC-IoT-E2E');
  await page.getByLabel('รหัสผ่าน Wi-Fi', { exact: true }).fill(WIFI_PASSWORD);
  await page.getByLabel('MQTT broker (IP หรือชื่อ server)').fill('10.77.0.5');
  await page.getByLabel('พอร์ต MQTT').fill('1884');
  await page.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }).click();

  // the board has been given what the server made for this gateway
  await page.waitForFunction(() => window.__fakePort.config.MqttPassword && window.__fakePort.written.includes('Restart 1'), null, { timeout: 30_000 });
  const cfg = await page.evaluate(() => window.__fakePort.config);
  expect(cfg).toMatchObject({ SSId1: 'ITSC-IoT-E2E', Password1: WIFI_PASSWORD, Topic: TOPIC, MqttUser: TOPIC, MqttHost: '10.77.0.5', MqttPort: '1884', TelePeriod: '60', SetOption115: '1' });
  expect(cfg.MqttPassword).toMatch(/^[A-Za-z0-9_-]{24,}$/);

  // meanwhile the "gateway" connects to the real broker with exactly those credentials and reports a sensor
  const gw = await mqtt.connectAsync(BROKER, {
    username: cfg.MqttUser, password: cfg.MqttPassword, will: { topic: `tele/${TOPIC}/LWT`, payload: Buffer.from('Offline'), retain: true, qos: 1 },
  });
  try {
    await gw.publishAsync(`tele/${TOPIC}/LWT`, 'Online', { retain: true, qos: 1 });
    const sensor = JSON.stringify({ Time: '2026-11-08T12:00:00', MI_E2E: { mac: NEW_MAC, Temperature: 24.1, Humidity: 50, Battery: 90, RSSI: -66 } });
    // the page starts watching once the board reports MQTT up; keep sending until it has seen us
    const ok = page.getByTestId('install-success');
    for (let i = 0; i < 40 && !(await ok.isVisible()); i += 1) {
      await gw.publishAsync(`tele/${TOPIC}/SENSOR`, sensor, { qos: 1 });
      await page.waitForTimeout(500);
    }
    await expect(ok).toContainText('ติดตั้งสำเร็จ');
    await expect(ok.getByTestId('install-sensors')).toContainText('a4:c1:38:e2:e7:77');
    await expect(ok.getByRole('link', { name: /ไปหน้าเซนเซอร์/ })).toBeVisible();
  } finally {
    await gw.endAsync(true);
  }

  // the WiFi password reached the board only
  const audit = JSON.stringify(await (await page.request.get('/api/audit?limit=100')).json());
  expect(audit).toContain('devices.gateway.create');
  expect(audit).toContain('devices.gateway.mqtt_password');
  expect(audit).toContain('settings.gateway_install');
  expect(audit).not.toContain(WIFI_PASSWORD);
  expect(audit).not.toContain(cfg.MqttPassword);

  // the next install is prefilled with the WiFi NAME (not the password)
  await page.reload();
  await page.getByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }).click();
  await expect(page.getByLabel('Wi-Fi (SSID สำหรับอุปกรณ์ IoT)')).toHaveValue('ITSC-IoT-E2E');
  await expect(page.getByLabel('รหัสผ่าน Wi-Fi', { exact: true })).toHaveValue('');

  // clean up: leave the shared e2e database as other specs expect it
  const gws = (await (await page.request.get('/api/gateways')).json()).gateways;
  const created = gws.find((g) => g.topic === TOPIC);
  const sensors = (await (await page.request.get('/api/sensors')).json()).sensors;
  const found = sensors.find((s) => s.mac === NEW_MAC);
  if (found) await page.request.delete(`/api/sensors/${found.id}`);
  await page.request.delete(`/api/gateways/${created.id}`);
});

test('USB setup: a wrong WiFi password is explained in Thai from the board log', async ({ page }) => {
  await page.addInitScript(withFakeSerial("{ bootMs: 60, wifi: 'bad_password' }"));
  await page.goto('/admin/gateways/install');
  await page.getByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }).click();
  await page.getByLabel('Topic ของ gateway').fill('e2e_usb_bad');
  await page.getByLabel('Wi-Fi (SSID สำหรับอุปกรณ์ IoT)').fill('ITSC-IoT-E2E');
  await page.getByLabel('รหัสผ่าน Wi-Fi', { exact: true }).fill(WIFI_PASSWORD);
  await page.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }).click();
  await expect(page.getByTestId('install-error')).toContainText('รหัสผ่าน Wi-Fi ไม่ถูกต้อง', { timeout: 60_000 });
  await expect(page.getByTestId('install-steps').locator('[data-step="wifi"]')).toHaveAttribute('data-status', 'error');
  await expect(page.locator('body')).not.toContainText(WIFI_PASSWORD);
  const gws = (await (await page.request.get('/api/gateways')).json()).gateways;
  const created = gws.find((g) => g.topic === 'e2e_usb_bad');
  if (created) await page.request.delete(`/api/gateways/${created.id}`);
});

test('a browser without Web Serial is told to use Chrome/Edge on a computer', async ({ page }) => {
  await page.addInitScript(() => { delete Navigator.prototype.serial; });
  await page.goto('/admin/gateways/install');
  await expect(page.getByTestId('install-unsupported')).toContainText('Chrome');
});

test('install mode without the firmware on the server explains how to get it (flashing itself is checked by hand with a real ESP32)', async ({ page }) => {
  await page.addInitScript(withFakeSerial());
  await page.goto('/admin/gateways/install');
  const flash = page.getByTestId('install-flash');
  const info = await (await page.request.get('/api/gateways/install/info')).json();
  expect(info.firmware.version).toBe('16.0.0');
  if (!info.firmware.factoryReady) {
    await expect(flash).toContainText('npm run fetch-firmware');
    expect((await page.request.get('/api/gateways/install/manifest')).status()).toBe(503);
  } else {
    await expect(flash.getByRole('button', { name: 'แฟลช Tasmota32-Bluetooth' })).toBeEnabled();
    expect((await page.request.get('/api/gateways/install/manifest')).status()).toBe(200);
  }
  expect((await page.request.get('/api/firmware/tasmota32-bluetooth.bin')).status()).toBe(info.firmware.otaReady ? 200 : 404);
});

// g2-gateway-incidents part 1: a board can never reach "localhost", so the page must not pre-fill it and must not accept it.
test('broker host: empty on a localhost page, refuses localhost / 127.x / ::1 before anything is created, remote defaults refuse it too', async ({ page }) => {
  await page.addInitScript(withFakeSerial('{ bootMs: 60 }'));
  await page.goto('/admin/gateways/install');
  await page.getByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }).click();
  const host = page.getByLabel('MQTT broker (IP หรือชื่อ server)');
  // the e2e server remembers the last install's address (10.77.0.5 from the first test), never "localhost"
  await expect(host).not.toHaveValue(/localhost|127\./);
  await expect(host).toHaveAttribute('placeholder', /192\.168\.137\.1/);

  await page.getByLabel('Topic ของ gateway').fill('e2e_usb_local');
  await page.getByLabel('Wi-Fi (SSID สำหรับอุปกรณ์ IoT)').fill('ITSC-IoT-E2E');
  await page.getByLabel('รหัสผ่าน Wi-Fi', { exact: true }).fill(WIFI_PASSWORD);
  for (const bad of ['localhost', '127.0.0.1', '::1']) {
    await host.fill(bad);
    await page.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }).click();
    await expect(page.getByText('บอร์ดต่อ localhost ไม่ได้ — ใส่ IP ของเครื่อง server ที่บอร์ดเข้าถึงได้')).toBeVisible();
  }
  const gws = (await (await page.request.get('/api/gateways')).json()).gateways;
  expect(gws.some((g) => g.topic === 'e2e_usb_local')).toBe(false); // nothing was created
  expect(await page.evaluate(() => window.__fakePort.written.length)).toBe(0); // nothing was sent to the board

  // the same rule on the server (the remembered default used by the install page and the remote settings)
  expect((await page.request.put('/api/gateways/install/defaults', { data: { mqttHost: 'localhost' } })).status()).toBe(400);
  const addr = await (await page.request.get('/api/gateways/install/addresses')).json();
  expect(Array.isArray(addr.addresses)).toBe(true);
});
