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
