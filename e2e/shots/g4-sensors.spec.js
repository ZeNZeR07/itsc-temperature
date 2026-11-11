import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import mqtt from 'mqtt';
import { fileURLToPath } from 'node:url';
import { storageStateFor, BASE_URL } from '../support.js';
import { openDb } from '../../backend/src/core/db.js';

// g4-sensors UI check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js g4-sensors
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g4-sensors`;
const BROKER = 'mqtt://127.0.0.1:1884';
const TOPIC = 'e2e_g4_shots';
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const mac = (i) => `a4c138e4b${String(i).padStart(3, '0')}`;
const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const LONG = 'เซนเซอร์ HQ2 มุมห้องด้านหลังใกล้ตู้เซิร์ฟเวอร์ชั้นสอง';

test('g4 screenshots', async ({ browser }) => {
  fs.mkdirSync(OUT, { recursive: true });
  const adminCtx = await browser.newContext({ storageState: storageStateFor('admin'), baseURL: BASE_URL });
  const api = adminCtx.request;
  const rooms = (await (await api.get('/api/rooms')).json()).rooms;
  const room = rooms[0];
  const { gateway } = await (await api.post('/api/gateways', { data: { topic: TOPIC, name: 'Gateway g4' } })).json();
  const secret = await (await api.post(`/api/gateways/${gateway.id}/mqtt-password`, { data: {} })).json();
  const gw = await mqtt.connectAsync(BROKER, { username: secret.username, password: secret.password });
  let n = 0;
  const send = async (m) => {
    n += 1;
    await gw.publishAsync(`tele/${TOPIC}/SENSOR`, JSON.stringify({ Time: new Date().toISOString().slice(0, 19), MI_X: { mac: m, Temperature: 23 + (n % 40) / 10, Humidity: 50, Battery: 88, RSSI: -66 } }), { qos: 1 });
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const snap = async (page, name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false }); };
  const full = async (page, name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }); };
  const made = [];
  const add = async (name, i, roomId, extra = {}) => {
    const r = await api.post('/api/sensors', { data: { name, mac: mac(i), roomId } });
    const s = (await r.json()).sensor;
    made.push(s.id);
    if (extra.x != null) await api.patch(`/api/sensors/${s.id}`, { data: { x_m: extra.x, y_m: extra.y } });
    await wait(15);
    return s;
  };

  try {
    // 0) before anything exists in "new / switched off": the centre page shows ONE line
    for (const [sz, viewport] of Object.entries(SIZES)) {
      const ctx = await browser.newContext({ storageState: storageStateFor('admin'), viewport, locale: 'th-TH', baseURL: BASE_URL });
      const page = await ctx.newPage();
      await page.goto(`/admin/rooms/${room.id}`);
      await page.waitForLoadState('networkidle').catch(() => {});
      await full(page, `admin-${sz}-centre-empty-new-ignored`);
      await ctx.close();
    }

    // 1) data: 6 sensors in the centre that talk, 1 that never did (+ a long name), 2 spare, 1 heard-only
    const talking = [];
    talking.push(await add('โต๊ะกลาง', 0, room.id, { x: 6, y: 3 }));
    talking.push(await add('มุมหน้าต่าง', 1, room.id, { x: 3, y: 2 }));
    talking.push(await add('ใกล้ประตู', 2, room.id, { x: 12, y: 3 }));
    talking.push(await add('ชั้นหนังสือ', 3, room.id));
    const never = await add('เซนเซอร์ใหม่ยังไม่ส่ง', 4, room.id, { x: 9, y: 4 });
    // a second never-reported sensor added 2 h ago: past the 60-min grace, so the live engine opens "ยังไม่เคยส่งข้อมูลมาแล้ว …"
    const late = await add('ติดตั้งค้าง', 7, room.id);
    { const db = openDb(DB); try { db.prepare('UPDATE sensors SET added_at = ? WHERE id = ?').run(Date.now() - 2 * 3600_000, late.id); } finally { db.close(); } }
    await add(LONG, 5, room.id);
    await add('ตัวสำรอง', 6, null);
    for (let r = 0; r < 3; r += 1) { for (let i = 0; i < 4; i += 1) await send(mac(i)); await wait(200); }
    const FRESH = ['a4c138e4bff0', 'a4c138e4bff1']; // one heard-only sensor per screen size (the add flow uses it up)
    for (let r = 0; r < 2; r += 1) { for (const f of FRESH) await send(f); await wait(200); }
    const keepAlive = setInterval(() => { for (let i = 0; i < 4; i += 1) send(mac(i)).catch(() => {}); for (const f of FRESH) send(f).catch(() => {}); }, 1500);

    try {
      for (const role of ['admin', 'staff']) {
        for (const [sz, viewport] of Object.entries(SIZES)) {
          const tag = `${role}-${sz}`;
          const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
          const page = await ctx.newPage();
          const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };

          await go('/admin/sensors');
          await full(page, `${tag}-sensors-page`);
          if (role === 'staff') {
            await go(`/admin/sensors/${never.id}`);
            await snap(page, `${tag}-sensor-detail-never`);
          }
          if (role === 'admin') {
            // row menus: first and last row
            const menus = page.locator('button[aria-haspopup="menu"]');
            await menus.first().click();
            await snap(page, `${tag}-sensors-menu-first-row`);
            await page.keyboard.press('Escape');
            await menus.last().click();
            await snap(page, `${tag}-sensors-menu-last-row`);
            await page.keyboard.press('Escape');
            // detail page + delete dialog (2 effects + toggle), then with the toggle open
            const first = (await (await api.get('/api/sensors')).json()).sensors.find((s) => s.mac === mac(0));
            await go(`/admin/sensors/${first.id}`);
            await snap(page, `${tag}-sensor-detail`);
            await page.getByRole('button', { name: /^ลบเซนเซอร์ / }).click();
            await snap(page, `${tag}-sensor-delete-dialog`);
            await page.getByText('รายละเอียด', { exact: true }).click();
            await snap(page, `${tag}-sensor-delete-dialog-details`);
            await page.keyboard.press('Escape');
            // never-reported sensor detail
            const fresh = (await (await api.get('/api/sensors')).json()).sensors.find((s) => s.mac === mac(4));
            await go(`/admin/sensors/${fresh.id}`);
            await snap(page, `${tag}-sensor-detail-never`);
          }

          await go(`/admin/rooms/${room.id}`);
          await full(page, `${tag}-centre-page`);
          if (role === 'admin') {
            // add the heard-only sensor to this centre: success box, list becomes empty -> one line + box stays
            await page.getByRole('button', { name: sz === 'desktop' ? /เพิ่มเข้าศูนย์นี้ a4:c1:38:e4:bf:f0/ : /เพิ่มเข้าศูนย์นี้ a4:c1:38:e4:bf:f1/ }).click();
            await snap(page, `${tag}-centre-add-form`);
            await page.getByRole('button', { name: /^เพิ่มเข้า(?!ศูนย์นี้)/ }).click();
            await page.waitForTimeout(800);
            await snap(page, `${tag}-centre-added-box`);
          }

          for (const [name, url] of [['dashboard', `/?roomId=${room.id}`], ['floorplan', `/floorplan?roomId=${room.id}`]]) {
            await go(url);
            await snap(page, `${tag}-${name}`);
          }
          if (role === 'admin') {
            await go('/admin/rules');
            await full(page, `${tag}-rules`);
          }
          await ctx.close();
        }
      }

      // the never-reported incident (opened by the live engine within ~1 min): list + detail label
      let inc = null;
      for (let i = 0; i < 90 && !inc; i += 1) {
        const all = (await (await api.get('/api/incidents?limit=200')).json()).incidents ?? [];
        inc = all.find((x) => x.type === 'sensor_offline' && x.target_kind === 'sensor' && x.target_id === late.id) ?? null;
        if (!inc) await wait(1000);
      }
      expect(inc, 'never-reported incident opened').not.toBeNull();
      for (const role of ['admin', 'staff']) {
        for (const [sz, viewport] of Object.entries(SIZES)) {
          const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
          const page = await ctx.newPage();
          await page.goto('/incidents');
          await page.waitForLoadState('networkidle').catch(() => {});
          await snap(page, `${role}-${sz}-incidents`);
          await page.goto(`/incidents/${inc.id}`);
          await page.waitForLoadState('networkidle').catch(() => {});
          await expect(page.getByText('ระยะเวลาที่ยังไม่เคยส่งข้อมูล')).toBeVisible();
          await snap(page, `${role}-${sz}-incident-never`);
          await ctx.close();
        }
      }

      // add flow: success message names the centre; the form is clean for the next one
      for (const [sz, viewport] of Object.entries(SIZES)) {
        const tag = `admin-${sz}`;
        const ctx = await browser.newContext({ storageState: storageStateFor('admin'), viewport, locale: 'th-TH', baseURL: BASE_URL });
        const page = await ctx.newPage();
        await page.goto('/admin/sensors');
        const form = page.getByRole('form', { name: 'เพิ่มเซนเซอร์' });
        await form.getByLabel('ชื่อเซนเซอร์').fill('เซนเซอร์ HQ2 A');
        const newMac = mac(sz === 'desktop' ? 20 : 21);
        await form.getByLabel('MAC').fill(newMac);
        await form.getByLabel('ศูนย์').selectOption(String(room.id));
        await snap(page, `${tag}-add-form-filled`);
        await form.getByRole('button', { name: 'บันทึกเซนเซอร์' }).click();
        await expect(page.getByRole('region', { name: 'สอบเทียบตอนนี้หรือไม่' })).toContainText('ในศูนย์');
        await snap(page, `${tag}-add-success`);
        await page.getByRole('button', { name: 'ข้ามไปก่อน (สอบเทียบภายหลังได้)' }).click();
        await expect(page.getByRole('form', { name: 'เพิ่มเซนเซอร์' }).getByLabel('ศูนย์')).toHaveValue('');
        await snap(page, `${tag}-add-form-reset`);
        const added = (await (await api.get('/api/sensors')).json()).sensors.find((s) => s.mac === newMac);
        if (added) made.push(added.id);
        await ctx.close();
      }
    } finally {
      clearInterval(keepAlive);
    }
  } finally {
    await gw.endAsync();
    const list = (await (await api.get('/api/sensors')).json()).sensors;
    for (const s of list) if (s.mac.startsWith('a4c138e4b')) await api.delete(`/api/sensors/${s.id}`);
    await api.delete(`/api/gateways/${gateway.id}`);
    await adminCtx.close();
  }
});
