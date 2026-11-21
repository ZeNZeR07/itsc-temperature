import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL, pickThaiDate } from '../support.js';

// g5-dates-small-ui final re-check (Opus) — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g5-recheck
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g5-dates-small-ui\recheck`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

for (const role of ['admin', 'staff']) {
  for (const [sizeName, viewport] of Object.entries(SIZES)) {
    test(`g5 recheck ${role} ${sizeName}`, async ({ browser }) => {
      fs.mkdirSync(OUT, { recursive: true });
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL, acceptDownloads: true });
      const page = await ctx.newPage();
      const tag = `${role}-${sizeName}`;
      const hscroll = [];
      const snap = async (name, full = false) => {
        await page.waitForTimeout(350);
        const over = await page.evaluate(() => { const el = globalThis.document.documentElement; return el.scrollWidth - el.clientWidth; });
        if (over > 0) hscroll.push(`${name}:${over}`);
        await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`), fullPage: full });
      };
      const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };

      // dashboard + mobile menu (P20)
      await go('/');
      await snap('dashboard', true);
      if (sizeName === 'phone') {
        await page.getByRole('button', { name: 'เมนู', exact: true }).click();
        await snap('menu-folded');
        await page.getByRole('button', { name: 'จัดการ', exact: true }).click();
        await snap('menu-manage-open', true);
        await page.keyboard.press('Escape');
      }

      // history: picker, range error, export preparing (P7 + P19)
      await go('/history');
      await snap('history');
      await page.getByLabel('วันที่เริ่ม', { exact: true }).click();
      await snap('history-picker');
      await page.keyboard.press('Escape');
      await pickThaiDate(page, 'วันที่เริ่ม', '2026-11-01');
      await pickThaiDate(page, 'วันที่สิ้นสุด', '2026-10-01');
      await snap('history-range-error');
      await go('/history');
      await page.route('**/api/reports/readings.csv*', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
      const dlP = page.waitForEvent('download');
      await page.getByRole('link', { name: 'ส่งออก CSV' }).click();
      await snap('history-export-preparing');
      const dl = await dlP;
      fs.writeFileSync(path.join(OUT, `export-${tag}.csv`), fs.readFileSync(await dl.path()));
      fs.writeFileSync(path.join(OUT, `export-${tag}.name.txt`), dl.suggestedFilename());
      await page.unroute('**/api/reports/readings.csv*');

      // incidents: picker on the right edge, dashboard link, day-start link
      await go('/incidents?state=all');
      await page.getByLabel('ถึงวันที่', { exact: true }).click();
      await snap('incidents-picker-to');
      await page.keyboard.press('Escape');
      await go(`/incidents?state=all&from=${Date.now() - 7 * 86400_000 + 37 * 60_000}`);
      await snap('incidents-from-link');
      await go(`/incidents?state=all&from=${Date.UTC(2026, 10, 4, 17, 0, 0)}`);
      await snap('incidents-from-daystart');

      // centre page (P13 save buttons / hours hint, P15 disabled reasons)
      await go('/admin/rooms/1');
      await snap('centre', true);

      // rules (P21)
      await go('/admin/rules');
      await snap('rules', true);
      const gw = page.getByTestId('rule-card').filter({ hasText: 'Gateway ขาดการเชื่อมต่อ' });
      await gw.getByTestId('rule-advanced').locator('summary').click();
      await snap('rules-gw-advanced');

      if (role === 'admin') {
        // rules: invalid -> summary keeps saved value; edited -> primary save; save -> toast
        const offline = gw.getByLabel('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)');
        const before = await offline.inputValue();
        await offline.fill('-5');
        await expect(gw.getByTestId('rule-summary')).not.toContainText(' - ');
        await gw.scrollIntoViewIfNeeded();
        await snap('rules-gw-invalid');
        await offline.fill(before);
        await gw.getByRole('button', { name: 'บันทึก', exact: true }).click();
        await snap('rules-toast');

        await go('/admin/rooms');
        await snap('rooms');
        await page.getByRole('button', { name: 'เพิ่มศูนย์ใหม่' }).click();
        await snap('rooms-add-open', true);

        // users (P27): first and last row actions, disabled user stable buttons
        await go('/admin/users');
        await snap('users', true);
        const rows = page.locator('tbody tr');
        const n = await rows.count();
        for (const [label, idx] of [['first', 0], ['last', n - 1]]) {
          const menu = rows.nth(idx).getByRole('button', { name: /⋯|เพิ่มเติม|ตัวเลือก/ });
          if (await menu.count()) { await menu.first().click(); await snap(`users-menu-${label}`, true); await page.keyboard.press('Escape'); }
        }

        await go('/admin/telegram');
        await snap('telegram', true);
        await go('/admin/audit');
        await page.getByLabel('ตั้งแต่วันที่', { exact: true }).click();
        await snap('audit-picker');
        await page.keyboard.press('Escape');
        await go('/admin/gateways');
        const gwLink = page.locator('a[href^="/admin/gateways/"]').first();
        if (await gwLink.count()) { await gwLink.click(); await page.waitForLoadState('networkidle').catch(() => {}); await snap('gateway-detail', true); }
        await go('/admin/sensors/1');
        await snap('sensor-detail', true);
        const disabledSave = page.locator('button[disabled]').first();
        if (await disabledSave.count()) { await disabledSave.hover({ force: true }); await snap('sensor-detail-disabled-hover'); }
        await go('/floorplan?roomId=1');
        const open2d = page.getByText(/ตั้งค่ารูปผัง/).first();
        if (await open2d.count()) { await open2d.click(); await snap('floorplan-files', true); }
      }
      await go('/calibration');
      await snap('calibration', true);

      fs.writeFileSync(path.join(OUT, `hscroll-${tag}.txt`), hscroll.join('\n') || 'none');
      await ctx.close();
    });
  }
}
