import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// g4-floorplan-ui UI check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js g4-floorplan-ui
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g4-floorplan-ui`;
const SIZES = { 1280: { width: 1280, height: 800 }, 390: { width: 390, height: 844 } };
const JSON_HDR = { Origin: BASE_URL, 'Content-Type': 'application/json' };

for (const role of ['admin', 'staff']) {
  for (const [sizeName, viewport] of Object.entries(SIZES)) {
    test(`g4 ${role} ${sizeName}`, async ({ browser }) => {
      fs.mkdirSync(OUT, { recursive: true });
      const phone = sizeName === '390';
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL, hasTouch: phone, isMobile: phone });
      const page = await ctx.newPage();
      const tag = `${role}-${sizeName}`;
      const snap = async (name, full = false) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`), fullPage: full }); };
      const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };

      // --- Part 1: sensors / AC on the walls (an admin context moves them through the API, restored at the end) ---
      const adminCtx = await browser.newContext({ storageState: storageStateFor('admin'), baseURL: BASE_URL });
      const api = adminCtx.request;
      const W = 23.88;
      const D = 6.31;
      const sensors = (await (await api.get('/api/readings/latest?roomId=1')).json()).sensors;
      const original = sensors.map((s) => ({ id: s.sensorId, x: s.x_m, y: s.y_m }));
      const spots = [[5.3, 0], [0, 3], [W, 3]];
      let acId = null;
      try {
        for (const [i, s] of sensors.entries()) {
          await api.patch(`/api/sensors/${s.sensorId}`, { headers: JSON_HDR, data: { x_m: spots[i][0], y_m: spots[i][1] } });
        }
        const ac = await (await api.post('/api/rooms/1/ac-units', { headers: JSON_HDR, data: { code: 'AC-W', name: 'แอร์ชิดผนังล่าง', x_m: 10, y_m: D, kind: 'cassette' } })).json();
        acId = ac.acUnit.id;
        await go('/floorplan');
        await expect(page.getByTestId('sensor-pin').first()).toBeVisible();
        await snap('plan2d-walls', true);
        // every sensor has a label inside the plan, and its circle is not cut by the plan edge
        const info = await page.evaluate(() => {
          const svg = globalThis.document.querySelector('svg[role="img"]');
          const vb = svg.viewBox.baseVal;
          return [...globalThis.globalThis.document.querySelectorAll('[data-testid="sensor-pin"]')].map((g) => {
            const c = g.querySelector('circle');
            const l = g.querySelector('[data-testid="pin-label"]');
            return { cx: +c.getAttribute('cx'), cy: +c.getAttribute('cy'), label: l ? l.textContent : null, ly: l ? +l.getAttribute('y') : null, vb: [vb.width, vb.height] };
          });
        });
        for (const p of info) {
          expect(p.label, JSON.stringify(p)).not.toBeNull();
          expect(p.ly).toBeGreaterThan(0);
          expect(p.ly).toBeLessThan(p.vb[1]);
          expect(p.cx).toBeGreaterThanOrEqual(0.25 - 1e-6);
          expect(p.cx).toBeLessThanOrEqual(p.vb[0] - 0.25 + 1e-6);
          expect(p.cy).toBeGreaterThanOrEqual(0.25 - 1e-6);
        }
        if (phone) {
          await page.getByRole('button', { name: 'ดูทั้งผัง' }).click().catch(() => {});
          await snap('plan2d-walls-whole', true);
        }
        await page.getByRole('button', { name: '3D', exact: true }).click();
        await page.waitForTimeout(2500);
        await snap('plan3d-walls', true);
      } finally {
        for (const o of original) await api.patch(`/api/sensors/${o.id}`, { headers: JSON_HDR, data: { x_m: o.x, y_m: o.y } });
        if (acId) await api.delete(`/api/ac-units/${acId}`, { headers: { Origin: BASE_URL } });
      }
      await go('/floorplan');
      await snap('plan2d-normal', true);
      await page.getByRole('button', { name: '3D', exact: true }).click();
      await page.waitForTimeout(2500);
      await snap('plan3d-normal', true);

      // --- Part 2 pages ---
      await go('/');
      await snap('dashboard', true);
      await go(`/incidents?state=all&from=${Date.now() - 7 * 86400_000 + 37 * 60_000}`);
      await snap('incidents-from-link', true);
      await go('/incidents');
      await snap('incidents-active', true);
      await go('/incidents?type=gateway_offline&state=resolved');
      await snap('incidents-empty-filter', true);
      await page.getByLabel('ตั้งแต่วันที่').click();
      await snap('incidents-datepicker-open');
      await page.keyboard.press('Escape');
      await go('/incidents/1');
      await snap('incident-detail', true);
      await go('/history');
      await snap('history', true);
      await go('/admin/rules');
      await snap('rules', true);
      if (role === 'admin') {
        const card = page.getByTestId('rule-card').first();
        const count = card.getByLabel('จำนวนครั้งที่แจ้งซ้ำ');
        await count.fill('2');
        await snap('rules-repeat-2', true);
        await count.fill('0');
        await snap('rules-repeat-0', true);
      }
      await go('/admin/audit');
      await snap('audit', true);
      await go('/admin/rooms/1');
      await snap('centre', true);
      await go('/admin/sensors');
      await snap('sensors', true);
      const menus = page.getByRole('button', { name: /เมนู|⋯/ });
      if (role === 'admin' && (await menus.count()) > 0) {
        await menus.last().click();
        await snap('sensors-menu-last');
        await page.keyboard.press('Escape');
        await menus.first().click();
        await snap('sensors-menu-first');
        await page.keyboard.press('Escape');
      }
      await go('/admin/gateways');
      await snap('gateways', true);
      if (role === 'admin') {
        await go('/admin/rooms');
        await snap('rooms', true);
        await go('/admin/system');
        await snap('system', true);
        await go('/admin/sensors');
        const link = page.getByRole('link', { name: /เซนเซอร์ 1/ }).first();
        if (await link.count()) {
          await link.click();
          await page.waitForLoadState('networkidle').catch(() => {});
          await snap('sensor-detail', true);
        }
      }
      // --- a very long centre name (dashboard select, incident cards, plan page) ---
      {
        const rooms = await (await adminCtx.request.get('/api/rooms')).json();
        const room = (rooms.rooms ?? rooms)[0];
        const longName = 'ITSC Corner Co-Working อาคารเรียนรวมชั้น 2 ฝั่งทิศตะวันออก';
        await adminCtx.request.patch(`/api/rooms/${room.id}`, { headers: JSON_HDR, data: { name: longName } });
        try {
          await go('/');
          await snap('dashboard-longname', true);
          await go('/incidents?state=all');
          await snap('incidents-longname', true);
          await go('/floorplan');
          await snap('plan-longname', true);
          const sw = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
          expect(sw).toBeLessThanOrEqual(0);
        } finally {
          await adminCtx.request.patch(`/api/rooms/${room.id}`, { headers: JSON_HDR, data: { name: room.name } });
        }
      }
      await adminCtx.close();
      await ctx.close();
    });
  }
}
