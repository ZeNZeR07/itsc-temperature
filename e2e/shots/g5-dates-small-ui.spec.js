import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { storageStateFor, BASE_URL, pickThaiDate } from '../support.js';

// g5-dates-small-ui UI check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js g5-dates-small-ui
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g5-dates-small-ui`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

for (const role of ['admin', 'staff']) {
  for (const [sizeName, viewport] of Object.entries(SIZES)) {
    test(`g5 part 1 dates ${role} ${sizeName}`, async ({ browser }) => {
      fs.mkdirSync(OUT, { recursive: true });
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
      const page = await ctx.newPage();
      const tag = `${role}-${sizeName}`;
      const snap = async (name, full = false) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`), fullPage: full }); };
      const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };

      await go('/history');
      await snap('p1-history');
      await page.getByLabel('วันที่เริ่ม', { exact: true }).click();
      await snap('p1-history-picker-from');
      await page.keyboard.press('Escape');
      await page.getByLabel('วันที่สิ้นสุด', { exact: true }).click();
      await snap('p1-history-picker-to');
      await page.keyboard.press('Escape');
      await pickThaiDate(page, 'วันที่เริ่ม', '2026-11-01');
      await pickThaiDate(page, 'วันที่สิ้นสุด', '2026-10-01');
      await snap('p1-history-error');

      await go('/incidents?state=all');
      await snap('p1-incidents');
      await pickThaiDate(page, 'ตั้งแต่วันที่', '2026-11-02');
      await page.getByLabel('ถึงวันที่', { exact: true }).click();
      await snap('p1-incidents-picker');

      if (role === 'admin') {
        await go('/admin/audit');
        await snap('p1-audit');
        await page.getByLabel('ตั้งแต่วันที่', { exact: true }).click();
        await snap('p1-audit-picker');
      }
      await ctx.close();
    });
  }
}

// ---- part 2 ----
const FIXTURE_HTML = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), '../fixtures/itsc-corner-3d.html');

for (const role of ['admin', 'staff']) {
  for (const [sizeName, viewport] of Object.entries(SIZES)) {
    test(`g5 part 2 ${role} ${sizeName}`, async ({ browser }) => {
      fs.mkdirSync(OUT, { recursive: true });
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL, acceptDownloads: true });
      const page = await ctx.newPage();
      const tag = `${role}-${sizeName}`;
      const snap = async (name, full = false) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`), fullPage: full }); };
      const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };
      const api = ctx.request;

      // P20: the mobile menu with จัดการ folded / opened
      await go('/');
      if (sizeName === 'phone') {
        await page.getByRole('button', { name: 'เมนู', exact: true }).click();
        await snap('p2-menu-folded');
        await page.getByRole('button', { name: 'จัดการ', exact: true }).click();
        await snap('p2-menu-manage-open', true);
      }

      // P19: history export states
      await go('/history');
      await snap('p2-history-export');
      const csv = page.getByRole('link', { name: 'ส่งออก CSV' });
      const [dl] = await Promise.all([page.waitForEvent('download'), csv.click()]);
      fs.writeFileSync(path.join(OUT, `p2-export-${tag}.csv`), fs.readFileSync(await dl.path()));

      await go('/incidents');
      await snap('p2-incidents');

      if (role === 'admin') {
        // P27/P13 users + centres
        await go('/admin/users');
        await snap('p2-users', true);
        await go('/admin/rooms');
        await snap('p2-rooms');
        await page.getByRole('button', { name: 'เพิ่มศูนย์ใหม่' }).click();
        await snap('p2-rooms-add-form-open', true);
        await go('/admin/rooms/1');
        await snap('p2-centre-full', true);
        // P15 / P21 / telegram / gateway / sensors
        await go('/admin/telegram');
        await snap('p2-telegram');
        await go('/admin/rules');
        await snap('p2-rules-full', true);
        const adv = page.getByTestId('rule-advanced').first();
        await adv.locator('summary').click();
        await snap('p2-rules-advanced-open', true);
        const gwId = (await (await api.get('/api/system/status')).json()).gateways?.[0]?.id;
        if (gwId) { await go(`/admin/gateways/${gwId}`); await snap('p2-gateway-detail', true); }
        await go('/admin/gateways');
        await snap('p2-gateways');
        await go('/admin/sensors/1');
        await snap('p2-sensor-detail', true);
        await go('/admin/system');
        await snap('p2-system');
        await go('/calibration');
        await snap('p2-calibration', true);
        // P28: file pickers on the floor plan (2D and 3D)
        await go('/floorplan?roomId=1');
        const open2d = page.getByText(/ตั้งค่ารูปผัง/).first();
        if (await open2d.count()) { await open2d.click(); await snap('p2-floorplan-2d-files', true); }
        const btn3d = page.getByRole('button', { name: '3D', exact: true });
        if (await btn3d.count()) {
          await btn3d.click();
          try {
            await page.getByText(/ตั้งค่าโมเดล/).first().click({ timeout: 8000 });
            await page.getByLabel('เลือกโมเดล 3D').setInputFiles(FIXTURE_HTML, { timeout: 8000 });
          } catch { /* the 3D panel may be folded on a phone: screenshot whatever is shown */ }
          await snap('p2-floorplan-3d-files', true);
        }
      } else {
        await go('/admin/rooms/1');
        await snap('p2-centre-staff', true);
        await go('/admin/rules');
        await snap('p2-rules-staff', true);
      }
      await ctx.close();
    });
  }
}
