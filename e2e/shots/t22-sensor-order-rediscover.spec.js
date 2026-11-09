import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import mqtt from 'mqtt';
import { storageStateFor, BASE_URL } from '../support.js';

// t22-sensor-order-rediscover UI check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js t22-sensor-order-rediscover
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\t22-sensor-order-rediscover`;
const BROKER = 'mqtt://127.0.0.1:1884';
const TOPIC = 'e2e_t22_shots';
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const NAMES = ['ทดลอง 1', 'ทดลอง2', 'โต๊ะกลาง', 'มุมหน้าต่าง', 'ใกล้ประตู', 'ชั้นหนังสือ', 'ห้องประชุม', 'ระเบียง', 'เสาต้นที่ 3', 'ตู้เซิร์ฟเวอร์', 'หลังห้อง', 'ทางเข้า'];
const mac = (i) => `a4c138e22b${String(i).padStart(2, '0')}`;

test('t22 screenshots', async ({ browser, request }) => {
  fs.mkdirSync(OUT, { recursive: true });
  const adminCtx = await browser.newContext({ storageState: storageStateFor('admin'), baseURL: BASE_URL });
  const api = adminCtx.request;
  const { gateway } = await (await api.post('/api/gateways', { data: { topic: TOPIC, name: 'Gateway t22' } })).json();
  const secret = await (await api.post(`/api/gateways/${gateway.id}/mqtt-password`, { data: {} })).json();
  const gw = await mqtt.connectAsync(BROKER, { username: secret.username, password: secret.password });
  let n = 0;
  const send = async (m) => {
    n += 1;
    await gw.publishAsync(`tele/${TOPIC}/SENSOR`, JSON.stringify({ Time: new Date().toISOString().slice(0, 19), MI_X: { mac: m, Temperature: 23 + (n % 40) / 10, Humidity: 50, Battery: 88, RSSI: -66 } }), { qos: 1 });
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ids = [];
  for (let i = 0; i < NAMES.length; i += 1) {
    const r = await api.post('/api/sensors', { data: { name: NAMES[i], mac: mac(i), roomId: i < 8 ? 1 : null } });
    ids.push((await r.json()).sensor.id);
    await wait(15);
  }
  for (let r = 0; r < 3; r += 1) { for (let i = 0; i < NAMES.length; i += 1) await send(mac(i)); await wait(200); }
  // "ทดลอง 1" was deleted and is heard again; another MAC is a plain first discovery
  expect((await api.delete(`/api/sensors/${ids[0]}`)).status()).toBe(200);
  const FRESH = 'a4c138e22bf0';
  for (let r = 0; r < 2; r += 1) { await send(mac(0)); await send(FRESH); await wait(200); }
  await expect.poll(async () => (await (await api.get('/api/sensors')).json()).sensors.find((s) => s.mac === mac(0))?.registered).toBe(0);
  const keepAlive = setInterval(() => { send(mac(0)).catch(() => {}); send(FRESH).catch(() => {}); }, 1500);

  const snap = async (page, name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false }); };
  const full = async (page, name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }); };

  try {
    for (const role of ['admin', 'staff']) {
      for (const [sz, viewport] of Object.entries(SIZES)) {
        const tag = `${role}-${sz}`;
        const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
        const page = await ctx.newPage();
        const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };

        await go('/admin/sensors');
        await full(page, `${tag}-sensors-page`);
        if (role === 'admin') {
          // add form from the rediscovered sensor: the wipe option
          await page.getByRole('button', { name: /เพิ่มเข้าระบบ a4:c1:38:e2:2b:00/ }).click();
          const wipe = page.getByLabel(/ล้างประวัติเดิมของเซนเซอร์นี้/);
          await expect(wipe).toBeVisible();
          await full(page, `${tag}-sensors-add-form-wipe-off`);
          await wipe.check();
          await full(page, `${tag}-sensors-add-form-wipe-on`);
          // first discovery: no wipe option
          await go('/admin/sensors');
          await page.getByRole('button', { name: /เพิ่มเข้าระบบ a4:c1:38:e2:2b:f0/ }).click();
          await page.waitForTimeout(600);
          await expect(page.getByLabel(/ล้างประวัติเดิมของเซนเซอร์นี้/)).toHaveCount(0);
          await full(page, `${tag}-sensors-add-form-first-discovery`);
          // typed MAC of a brand-new sensor: nothing offered; typed MAC of an old one: offered
          await go('/admin/sensors');
          await page.getByRole('form', { name: 'เพิ่มเซนเซอร์' }).getByLabel('MAC').fill('a4:c1:38:e2:2b:00');
          await expect(page.getByLabel(/ล้างประวัติเดิมของเซนเซอร์นี้/)).toBeVisible();
          await snap(page, `${tag}-sensors-add-form-typed-mac`);
          // row menus: first and last row
          await go('/admin/sensors');
          const menus = page.locator('button[aria-haspopup="menu"]');
          await menus.first().click();
          await snap(page, `${tag}-sensors-menu-first-row`);
          await page.keyboard.press('Escape');
          await menus.last().click();
          await snap(page, `${tag}-sensors-menu-last-row`);
          await page.keyboard.press('Escape');
          // detail page + delete dialog (explanation about coming back)
          await go(`/admin/sensors/${ids[2]}`);
          await snap(page, `${tag}-sensor-detail`);
          await page.getByRole('button', { name: /^ลบเซนเซอร์ / }).click();
          await snap(page, `${tag}-sensor-delete-dialog`);
          await page.keyboard.press('Escape');
        }

        await go('/admin/rooms/1');
        await full(page, `${tag}-centre-page`);
        if (role === 'admin') {
          await page.getByRole('button', { name: /เพิ่มเข้าศูนย์นี้ a4:c1:38:e2:2b:00/ }).click();
          await expect(page.getByLabel(/ล้างประวัติเดิมของเซนเซอร์นี้/)).toBeVisible();
          await full(page, `${tag}-centre-add-form-wipe`);
        }

        for (const [name, url] of [['dashboard', '/'], ['history', '/history'], ['calibration', '/calibration'], ['floorplan', '/floorplan?roomId=1'], ['audit', '/admin/audit']]) {
          await go(url);
          await snap(page, `${tag}-${name}`);
        }
        await ctx.close();
      }
    }
    // AFTER the re-add (reviewer: show the success state and that the re-added sensor is now last)
    for (const [sz, viewport] of Object.entries(SIZES)) {
      const tag = `admin-${sz}`;
      const ctx = await browser.newContext({ storageState: storageStateFor('admin'), viewport, locale: 'th-TH', baseURL: BASE_URL });
      const page = await ctx.newPage();
      const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };
      if (sz === 'desktop') {
        await go('/admin/sensors');
        await page.getByRole('button', { name: /เพิ่มเข้าระบบ a4:c1:38:e2:2b:00/ }).click();
        await page.getByLabel(/ล้างประวัติเดิมของเซนเซอร์นี้/).check();
        await page.getByRole('button', { name: 'บันทึกเซนเซอร์' }).click();
        await expect(page.getByText(/เพิ่มเซนเซอร์ .* แล้ว/).first()).toBeVisible();
        await snap(page, `${tag}-readd-success`);
        await go('/admin/rooms/1');
        await page.getByRole('button', { name: /เพิ่มเข้าศูนย์นี้ a4:c1:38:e2:2b:f0/ }).click();
        await page.getByRole('button', { name: /^เพิ่มเข้า(?!ศูนย์นี้)/ }).click();
        await page.waitForTimeout(800);
      }
      await go('/admin/sensors');
      await full(page, `${tag}-sensors-after-readd`);
      await go('/admin/rooms/1');
      await full(page, `${tag}-centre-after-readd`);
      await ctx.close();
    }
  } finally {
    clearInterval(keepAlive);
    await gw.endAsync();
    await adminCtx.close();
  }
});
