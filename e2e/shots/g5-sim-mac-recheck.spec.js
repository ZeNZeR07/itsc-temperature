import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL, seededIncidentId } from '../support.js';

// g5-sim-mac final re-check (Opus) — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g5-sim-mac-recheck
// Seed has 3 simulated sensors (02:51:4d…). Adds 2 real-looking ones (a4:c1:38…, one in no centre) and extra simulated ones
// (one long name) so lists are long and every page shows both kinds; also opens menus/panels/tables (interactive states).
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g5-sim-mac\recheck`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

test.use({ actionTimeout: 10_000, navigationTimeout: 30_000 });

test('g5 sim-mac recheck screenshots', async ({ browser }) => {
  test.setTimeout(900_000);
  fs.mkdirSync(OUT, { recursive: true });
  const problems = [];
  const admin = await browser.newContext({ storageState: storageStateFor('admin'), baseURL: BASE_URL });
  const add = async (data) => { const r = await admin.request.post('/api/sensors', { data }); expect(r.status()).toBe(201); return (await r.json()).sensor; };
  const created = [];
  const real = await add({ name: 'โต๊ะริมหน้าต่าง (เซนเซอร์จริง)', mac: 'a4c1384167e1', roomId: 1 });
  created.push(real);
  await admin.request.patch(`/api/sensors/${real.id}`, { data: { x_m: 9, y_m: 3.155 } });
  created.push(await add({ name: 'เซนเซอร์จริงยังไม่ระบุศูนย์', mac: 'a4c138746cf9' }));
  created.push(await add({ name: 'เซนเซอร์จำลองชื่อยาวมากสำหรับทดสอบการตัดข้อความบนมือถือ', mac: '02514d000009', roomId: 1 }));
  for (let i = 10; i < 16; i++) created.push(await add({ name: `จำลองเพิ่ม ${i}`, mac: `02514d0000${i}`, roomId: 1 }));
  const sensors = (await (await admin.request.get('/api/sensors')).json()).sensors;
  const sim = sensors.find((s) => s.mac === '02514d000001');
  const incidentId = seededIncidentId();

  try {
    for (const role of ['admin', 'staff']) {
      for (const [sizeName, viewport] of Object.entries(SIZES)) {
        const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
        const page = await ctx.newPage();
        const tag = `${role}-${sizeName}`;
        const snap = async (name, full = true) => {
          await page.waitForTimeout(400);
          const over = await page.evaluate(() => { const el = globalThis.document.documentElement; return el.scrollWidth - el.clientWidth; });
          if (over > 0) problems.push(`${name}-${tag}: horizontal scroll ${over}px`);
          await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`), fullPage: full });
        };
        const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };

        await go('/admin/sensors');
        await snap('a1-sensors');
        const menus = page.locator('button[aria-haspopup="menu"]').filter({ visible: true });
        const n = await menus.count();
        for (const [label, idx] of [['first', 0], ['last', n - 1]]) {
          if (n === 0) break;
          await menus.nth(idx).scrollIntoViewIfNeeded();
          await menus.nth(idx).click();
          await snap(`a2-sensors-menu-${label}`, false);
          await page.keyboard.press('Escape');
        }
        await go('/admin/rooms/1');
        await snap('b1-centre');
        await go(`/admin/sensors/${sim.id}`);
        await snap('c1-detail-sim');
        await page.getByRole('tab', { name: 'สอบเทียบ' }).click().catch(() => {});
        await snap('c2-detail-sim-calibration');
        await go(`/admin/sensors/${real.id}`);
        await snap('c3-detail-real');
        await go(`/admin/sensors/${created[2].id}`);
        await snap('c4-detail-longsim');
        await go('/');
        await snap('d1-dashboard');
        await page.getByText(/ตารางค่าล่าสุด/).click();
        await snap('d2-dashboard-table-open');
        await go('/incidents');
        await snap('e1-incidents');
        await go(`/incidents/${incidentId}`);
        await snap('e2-incident-detail');
        await go('/floorplan?roomId=1');
        await snap('f1-floorplan');
        await page.getByTestId('ac-pin').first().click({ timeout: 3000 }).catch(() => {});
        await snap('f2-floorplan-ac-panel');
        await go('/floorplan?roomId=1');
        if (sizeName === 'desktop') await page.getByTestId('sensor-pin').first().click({ timeout: 3000 }).catch(() => {});
        else await page.getByTestId('pin-card').first().click({ timeout: 3000 }).catch(() => {});
        await snap('f3-floorplan-pin');
        if (role === 'admin') {
          await go('/floorplan?roomId=1');
          await page.getByRole('button', { name: 'แก้ไขผัง', exact: true }).click({ timeout: 3000 }).catch(() => {});
          await page.getByRole('button', { name: /วางเซนเซอร์/ }).click().catch(() => {});
          await snap('f4-floorplan-place-tool');
        }
        await go('/history');
        await snap('g1-history');
        await ctx.close();
      }
    }
  } finally {
    for (const s of created) await admin.request.delete(`/api/sensors/${s.id}`);
  }
  fs.writeFileSync(path.join(OUT, 'problems.json'), JSON.stringify(problems, null, 2));
  console.log('PROBLEMS', JSON.stringify(problems));
});
