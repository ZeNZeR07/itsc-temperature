import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// t19 screenshot check (not part of the normal e2e run): run with
//   npx playwright test -c e2e/screenshots.config.js t19-rowmenu-and-leftovers
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\t19-rowmenu-and-leftovers`;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, '..', 'fixtures');
const SIZES = [[1280, 800], [390, 844]];

const settle = async (page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(600); };

async function stubCdn(page) {
  const file = (name) => ({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(FIX, 'vendor', name)) });
  await page.route('https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.min.js', (r) => r.fulfill(file('three-0.128.0.min.js')));
  await page.route('https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js', (r) => r.fulfill(file('OrbitControls-0.128.0.js')));
  await page.route('https://fonts.googleapis.com/**', (r) => r.abort());
}

for (const role of ['admin', 'staff']) {
  for (const [w, h] of SIZES) {
    test(`t19 shots ${role} ${w}`, async ({ browser }) => {
      test.setTimeout(280_000);
      fs.mkdirSync(OUT, { recursive: true });
      const shot = (page, name, full = true) => page.screenshot({ path: path.join(OUT, `${role}-${name}-${w}.png`), fullPage: full });
      const adminCtx = await browser.newContext({ storageState: storageStateFor('admin'), viewport: { width: w, height: h }, locale: 'th-TH' });
      const ctx = role === 'admin' ? adminCtx : await browser.newContext({ storageState: storageStateFor(role), viewport: { width: w, height: h }, locale: 'th-TH' });
      const api = (p, opts) => adminCtx.request.fetch(`${BASE_URL}${p}`, { headers: { Origin: BASE_URL }, ...opts });

      // long lists: extra sensors in the centre, gateways, users
      if (role === 'admin' && w === 1280) {
        for (let i = 0; i < 6; i += 1) {
          await api('/api/sensors', { method: 'POST', data: { name: `เซนเซอร์ทดสอบ ${i + 1}`, mac: `a4c138ff00${String(i).padStart(2, '0')}`, roomId: 1 } });
          await api('/api/gateways', { method: 'POST', data: { topic: `t19_gw_${i}`, name: `Gateway ทดสอบ ${i + 1}` } });
          await api('/api/users', { method: 'POST', data: { username: `t19_user_${i}`, displayName: `ผู้ใช้ทดสอบ ${i + 1}`, password: 'T19-pass-1234567', role: 'viewer' } });
        }
      }

      const page = await ctx.newPage();
      const pages = [
        ['dashboard', '/'], ['floorplan', '/floorplan'], ['sensors', '/admin/sensors'], ['rooms', '/admin/rooms'], ['centre', '/admin/rooms/1'],
        ['sensor-detail', '/admin/sensors/1'], ['gateways', '/admin/gateways'], ['users', '/admin/users'],
      ];
      for (const [name, url] of pages) {
        await page.goto(url); await settle(page); await shot(page, name);
      }

      // every ⋯ menu: first and last row
      for (const [name, url] of [['sensors', '/admin/sensors'], ['centre', '/admin/rooms/1'], ['gateways', '/admin/gateways'], ['users', '/admin/users']]) {
        await page.goto(url); await settle(page);
        const tables = page.locator('table').filter({ has: page.locator('tbody [aria-haspopup="menu"]') });
        const n = await tables.count();
        for (let i = 0; i < n; i += 1) {
          const buttons = tables.nth(i).locator('tbody [aria-haspopup="menu"]');
          for (const which of ['first', 'last']) {
            const btn = which === 'first' ? buttons.first() : buttons.last();
            await btn.scrollIntoViewIfNeeded();
            await btn.click();
            await page.waitForTimeout(250);
            await shot(page, `menu-${name}-t${i}-${which}`, false);
            await page.keyboard.press('Escape');
          }
        }
      }

      // detail page: danger section + delete dialog
      await page.goto('/admin/sensors/1'); await settle(page);
      const del = page.getByRole('button', { name: /^ลบเซนเซอร์ / });
      if (await del.count()) {
        await del.scrollIntoViewIfNeeded();
        await shot(page, 'sensor-detail-danger', false);
        await del.click(); await page.waitForTimeout(300); await shot(page, 'sensor-delete-dialog', false);
        await page.keyboard.press('Escape');
      }
      // centre page: danger section
      await page.goto('/admin/rooms/1'); await settle(page);
      const arch = page.getByRole('button', { name: 'ลบศูนย์', exact: true });
      if (await arch.count()) { await arch.scrollIntoViewIfNeeded(); await shot(page, 'centre-danger', false); }

      // floor plan 3D with a model: alignment panel (admin only)
      if (role === 'admin') {
        await stubCdn(page);
        page.on('dialog', (d) => d.accept());
        await page.goto('/floorplan'); await settle(page);
        await page.getByRole('button', { name: '3D', exact: true }).click();
        const fold = page.getByRole('button', { name: 'แก้ไขผัง', exact: true });
        if (await fold.count()) await fold.click(); // phone: the editor is folded
        await page.getByLabel('อัปโหลดโมเดล 3D').setInputFiles(path.join(FIX, 'itsc-corner-3d.html'));
        await page.getByText('อัปโหลดโมเดล 3D แล้ว').waitFor({ timeout: 60_000 });
        await page.waitForTimeout(1500);
        await shot(page, 'floorplan-3d-aligned');
        const group = page.getByRole('group', { name: 'ปรับตำแหน่งโมเดล 3D' });
        await group.getByLabel('หมุน (องศา)').fill('90');
        await group.getByRole('button', { name: 'จัดให้อยู่มุม 0,0 อีกครั้ง' }).click();
        await page.waitForTimeout(1200);
        await shot(page, 'floorplan-3d-realigned');
        // upload again over the unsaved alignment: the confirm text
        const asked = [];
        page.removeAllListeners('dialog');
        page.on('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
        await page.getByLabel('อัปโหลดโมเดล 3D').setInputFiles(path.join(FIX, 'itsc-corner-3d.html'));
        await page.waitForTimeout(500);
        fs.writeFileSync(path.join(OUT, `admin-replace-confirm-text-${w}.txt`), asked.join('\n'));
        page.removeAllListeners('dialog');
        page.on('dialog', (d) => d.accept());
        await page.getByRole('button', { name: 'ลบโมเดล 3D' }).click();
        await page.waitForTimeout(800);
      }
      await ctx.close();
      if (ctx !== adminCtx) await adminCtx.close();
    });
  }
}
