import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { storageStateFor, seededIncidentId, BASE_URL } from '../support.js';

// Screenshot audit: every page, every role, desktop + mobile → SHOTS_DIR/<role>-<page>-<width>.png
const OUT = process.env.SHOTS_DIR ?? 'G:\ITSC\_runs\shots\t18-ui-audit';
const SIZES = [[1280, 800], [390, 844]];

const hasAdminPages = (role) => role !== 'viewer';
const pages = (role, ids) => [
  ['dashboard', '/'],
  ['floorplan', '/floorplan'],
  ['floorplan-3d', '/floorplan', async (page) => { await page.getByRole('button', { name: '3D', exact: true }).click(); await page.waitForTimeout(3500); }],
  ['history', '/history'],
  ['incidents', '/incidents'],
  ['incident-detail', `/incidents/${ids.incident}`],
  ...(hasAdminPages(role) ? [
    ['sensors', '/admin/sensors'],
    ['sensor-detail', `/admin/sensors/${ids.sensor}`],
    ['sensor-detail-raw', `/admin/sensors/${ids.sensor}?tab=raw`],
    ['sensor-detail-calibration', `/admin/sensors/${ids.sensor}?tab=calibration`],
    ['rooms', '/admin/rooms'],
    ['centre', '/admin/rooms/1'],
    ['rules', '/admin/rules'],
    ['system', '/admin/system'],
    ['gateways', '/admin/gateways'],
    ['audit', '/admin/audit'],
    ['users', '/admin/users'],
    ['telegram', '/admin/telegram'],
  ] : [['forbidden-admin', '/admin/sensors']]),
  ['not-found', '/no-such-page'],
];

for (const role of ['admin', 'staff', 'viewer']) {
  for (const [w, h] of SIZES) {
    test(`shots ${role} ${w}`, async ({ browser }) => {
      fs.mkdirSync(OUT, { recursive: true });
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport: { width: w, height: h }, locale: 'th-TH' });
      const page = await ctx.newPage();
      const api = (p) => ctx.request.get(`${BASE_URL}${p}`, { headers: { Origin: BASE_URL } }).then((r) => r.json());
      const sensors = await api('/api/sensors');
      const ids = { incident: seededIncidentId(), sensor: (sensors.sensors ?? sensors)[0].id };
      for (const [name, url, act] of pages(role, ids)) {
        await page.goto(url);
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.waitForTimeout(1200);
        if (act) await act(page).catch(() => {});
        await page.screenshot({ path: path.join(OUT, `${role}-${name}-${w}.png`), fullPage: true });
      }
      await ctx.close();
      if (role === 'admin') { // login page (logged out)
        const c2 = await browser.newContext({ viewport: { width: w, height: h }, locale: 'th-TH' });
        const p2 = await c2.newPage();
        await p2.goto(BASE_URL);
        await p2.waitForTimeout(800);
        await p2.screenshot({ path: path.join(OUT, `anon-login-${w}.png`), fullPage: true });
        await c2.close();
      }
    });
  }
}
