import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import mqtt from 'mqtt';
import { fileURLToPath } from 'node:url';
import { storageStateFor, BASE_URL } from '../support.js';
import { openDb } from '../../backend/src/core/db.js';

// g4b-sensors-polish UI check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js g4b-sensors-polish
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g4b-sensors-polish`;
const BROKER = 'mqtt://127.0.0.1:1884';
const TOPIC = 'e2e_g4b_shots';
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const mac = (i) => `a4c138e4c${String(i).padStart(3, '0')}`;
const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const LONG = 'เซนเซอร์ HQ2 มุมห้องด้านหลังใกล้ตู้เซิร์ฟเวอร์ชั้นสอง';

test('g4b screenshots', async ({ browser }) => {
  fs.mkdirSync(OUT, { recursive: true });
  const adminCtx = await browser.newContext({ storageState: storageStateFor('admin'), baseURL: BASE_URL });
  const api = adminCtx.request;
  const rooms = (await (await api.get('/api/rooms')).json()).rooms;
  const room = rooms[0];
  const { gateway } = await (await api.post('/api/gateways', { data: { topic: TOPIC, name: 'Gateway g4b' } })).json();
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
    const talking = [];
    talking.push(await add('โต๊ะกลาง', 0, room.id, { x: 6, y: 3 }));
    talking.push(await add('มุมหน้าต่าง', 1, room.id, { x: 3, y: 2 }));
    talking.push(await add('ใกล้ประตู', 2, room.id, { x: 12, y: 3 }));
    await add('เซนเซอร์ใหม่ยังไม่ส่ง', 4, room.id, { x: 9, y: 4 });
    const late = await add('ติดตั้งค้าง', 7, room.id);
    { const db = openDb(DB); try { db.prepare('UPDATE sensors SET added_at = ? WHERE id = ?').run(Date.now() - 2 * 3600_000, late.id); } finally { db.close(); } }
    await add(LONG, 5, room.id);
    await add('ตัวสำรอง', 6, null);
    for (let r = 0; r < 3; r += 1) { for (let i = 0; i < 3; i += 1) await send(mac(i)); await wait(200); }
    const keepAlive = setInterval(() => { for (let i = 0; i < 3; i += 1) send(mac(i)).catch(() => {}); }, 1500);

    try {
      const pageFor = async (role, viewport) => {
        const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
        const page = await ctx.newPage();
        const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };
        return { ctx, page, go };
      };
      const menuShots = async (page, tag, name) => {
        const menus = page.locator('button[aria-haspopup="menu"]');
        for (const which of ['first', 'last']) {
          const b = which === 'first' ? menus.first() : menus.last();
          await b.scrollIntoViewIfNeeded();
          await b.click();
          await snap(page, `${tag}-${name}-menu-${which}-card`);
          await page.keyboard.press('Escape');
        }
      };

      // A) nothing calibrated: no สอบเทียบ column; then one sensor calibrated: the column appears
      for (const phase of ['no-calibration', 'with-calibration']) {
        if (phase === 'with-calibration') {
          const db = openDb(DB);
          try { db.prepare('UPDATE sensors SET calibrated_at = ?, offset_c = -0.3 WHERE mac = ?').run(Date.now() - 86400_000, mac(0)); } finally { db.close(); }
        }
        for (const role of ['admin', 'staff']) {
          for (const [sz, viewport] of Object.entries(SIZES)) {
            const tag = `${role}-${sz}-${phase}`;
            const { ctx, page, go } = await pageFor(role, viewport);
            await go('/admin/sensors');
            await full(page, `${tag}-sensors-page`);
            if (role === 'admin') await menuShots(page, tag, 'sensors');
            await go(`/admin/rooms/${room.id}`);
            await full(page, `${tag}-centre-page`);
            if (role === 'admin' && phase === 'no-calibration') await menuShots(page, tag, 'centre');
            await ctx.close();
          }
        }
      }

      // B) the never-reported incident (opened by the live engine within ~1 min): list + detail
      let inc = null;
      for (let i = 0; i < 90 && !inc; i += 1) {
        const all = (await (await api.get('/api/incidents?limit=200')).json()).incidents ?? [];
        inc = all.find((x) => x.type === 'sensor_offline' && x.target_kind === 'sensor' && x.target_id === late.id) ?? null;
        if (!inc) await wait(1000);
      }
      expect(inc, 'never-reported incident opened').not.toBeNull();
      for (const role of ['admin', 'staff', 'viewer']) {
        for (const [sz, viewport] of Object.entries(SIZES)) {
          const { ctx, page, go } = await pageFor(role, viewport);
          await go('/incidents');
          await snap(page, `${role}-${sz}-incidents`);
          await go(`/incidents/${inc.id}`);
          await expect(page.getByRole('heading', { name: 'เซนเซอร์ยังไม่เคยส่งข้อมูล' })).toBeVisible();
          await expect(page.getByText('กราฟ 2 ชั่วโมงรอบเวลาเปิดเหตุการณ์')).toHaveCount(0);
          await full(page, `${role}-${sz}-incident-never`);
          await ctx.close();
        }
      }
      // B2) the never-reported sensor's own detail page (no "-" rows, offset "ยังไม่สอบเทียบ")
      for (const role of ['admin', 'staff']) {
        for (const [sz, viewport] of Object.entries(SIZES)) {
          const { ctx, page, go } = await pageFor(role, viewport);
          await go(`/admin/sensors/${late.id}`);
          await full(page, `${role}-${sz}-sensor-detail-never`);
          await go(`/admin/sensors/${talking[0].id}`);
          await full(page, `${role}-${sz}-sensor-detail-reporting`);
          await ctx.close();
        }
      }
      // B3) the sensor starts reporting: the incident auto-closes, its 2-hour window now holds readings -> the chart card is back
      {
        const keep = setInterval(() => { send(mac(7)).catch(() => {}); }, 1000);
        let closed = null;
        for (let i = 0; i < 90 && !closed; i += 1) {
          const d = (await (await api.get(`/api/incidents/${inc.id}`)).json()).incident;
          if (d && d.closed_at) closed = d; else await wait(1000);
        }
        clearInterval(keep);
        expect(closed, 'never-reported incident closed after the first reading').not.toBeNull();
        for (const role of ['admin', 'staff']) {
          for (const [sz, viewport] of Object.entries(SIZES)) {
            const { ctx, page, go } = await pageFor(role, viewport);
            await go(`/incidents/${inc.id}`);
            await expect(page.getByText('กราฟ 2 ชั่วโมงรอบเวลาเปิดเหตุการณ์')).toBeVisible();
            await full(page, `${role}-${sz}-incident-never-closed-with-chart`);
            await ctx.close();
          }
        }
      }
      // a normal (has reported) sensor incident keeps the chart card: use the dashboard/floorplan only for the status badges
      for (const role of ['admin', 'staff']) {
        for (const [sz, viewport] of Object.entries(SIZES)) {
          const { ctx, page, go } = await pageFor(role, viewport);
          for (const [name, url] of [['dashboard', `/?roomId=${room.id}`], ['floorplan', `/floorplan?roomId=${room.id}`]]) {
            await go(url);
            await snap(page, `${role}-${sz}-${name}`);
          }
          await ctx.close();
        }
      }
    } finally {
      clearInterval(keepAlive);
    }
  } finally {
    await gw.endAsync();
    const list = (await (await api.get('/api/sensors')).json()).sensors;
    for (const s of list) if (s.mac.startsWith('a4c138e4c')) await api.delete(`/api/sensors/${s.id}`);
    await api.delete(`/api/gateways/${gateway.id}`);
    await adminCtx.close();
  }
});
