import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL, seededIncidentId } from '../support.js';

// g5-sim-mac screenshot audit — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g5-sim-mac
// The seed has 3 SIMULATED sensors (02:51:4d…); this adds one REAL-looking one (a4:c1:38…) so every page shows both kinds.
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g5-sim-mac`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const REAL_NAME = 'โต๊ะริมหน้าต่าง (เซนเซอร์จริง)';

test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

test('g5 sim-mac screenshots', async ({ browser }) => {
  test.setTimeout(600_000);
  fs.mkdirSync(OUT, { recursive: true });
  const problems = [];
  const adminCtx = await browser.newContext({ storageState: storageStateFor('admin'), baseURL: BASE_URL });
  const created = await adminCtx.request.post('/api/sensors', { data: { name: REAL_NAME, mac: 'a4c1384167e1', roomId: 1 } });
  expect(created.status()).toBe(201);
  const real = (await created.json()).sensor;
  await adminCtx.request.patch(`/api/sensors/${real.id}`, { data: { x_m: 9, y_m: 3.155 } });
  // fix round: a very long simulated name (phone cards must wrap to 2 lines, the place-tool <select> must not widen the page)
  const longSim = await adminCtx.request.post('/api/sensors', { data: { name: 'เซนเซอร์จำลองชื่อยาวมากสำหรับทดสอบการตัดข้อความบนมือถือ', mac: '02514d000009', roomId: 1 } });
  expect(longSim.status()).toBe(201);
  const longSimId = (await longSim.json()).sensor.id;
  const sensors = (await (await adminCtx.request.get('/api/sensors')).json()).sensors;
  const sim = sensors.find((s) => s.mac === '02514d000001');
  const incidentId = seededIncidentId();

  try {
    for (const role of ['admin', 'staff']) {
      for (const [sizeName, viewport] of Object.entries(SIZES)) {
        const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
        const page = await ctx.newPage();
        const tag = `${role}-${sizeName}`;
        const snap = async (name) => {
          await page.waitForTimeout(500);
          const over = await page.evaluate(() => { const el = globalThis.document.documentElement; return el.scrollWidth - el.clientWidth; });
          if (over > 0) problems.push(`${name}-${tag}: horizontal scroll ${over}px`);
          await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`), fullPage: true });
        };
        const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };

        await go('/admin/sensors');
        await snap('1-admin-sensors');
        await go('/admin/rooms/1');
        await snap('2-centre-page');
        await go(`/admin/sensors/${sim.id}`);
        await snap('3-sensor-detail-simulated');
        await go(`/admin/sensors/${real.id}`);
        await snap('4-sensor-detail-real');
        await go('/');
        await snap('5-dashboard');
        await go('/incidents');
        await snap('6-incidents-list');
        await go(`/incidents/${incidentId}`);
        await snap('7-incident-detail');
        await go('/floorplan?roomId=1');
        await snap('8-floorplan-view');
        await go('/');
        await page.getByText(/ตารางค่าล่าสุด/).click();
        await snap('5b-dashboard-table-open');
        await go('/history');
        await snap('9-history');
        await go('/floorplan?roomId=1');
        await page.getByTestId('ac-pin').first().click({ timeout: 3000 }).catch(() => {});
        await snap('12-floorplan-ac-panel');
        if (role === 'admin') {
          await go('/floorplan?roomId=1');
          await page.getByRole('button', { name: 'แก้ไขผัง', exact: true }).click({ timeout: 3000 }).catch(() => {}); // phone only: the editor is folded
          if (sizeName === 'desktop') await page.getByTestId('sensor-pin').first().click();
          else await page.getByTestId('pin-card').first().click();
          await snap('10-floorplan-pin-panel');
          await go('/floorplan?roomId=1');
          await page.getByRole('button', { name: 'แก้ไขผัง', exact: true }).click({ timeout: 3000 }).catch(() => {}); // phone only: the editor is folded
          await page.getByRole('button', { name: /วางเซนเซอร์/ }).click().catch(() => {});
          await snap('11-floorplan-place-tool');
        }
        await ctx.close();
      }
    }
  } finally {
    await adminCtx.request.delete(`/api/sensors/${real.id}`);
    await adminCtx.request.delete(`/api/sensors/${longSimId}`);
  }
  console.log('PROBLEMS', JSON.stringify(problems));
});
