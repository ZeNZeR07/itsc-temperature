import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// g5-dates-small-ui fix-round UI check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js g5-dates-small-ui-fix
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g5-dates-small-ui`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

for (const role of ['admin', 'staff']) {
  for (const [sizeName, viewport] of Object.entries(SIZES)) {
    test(`g5 fix ${role} ${sizeName}`, async ({ browser }) => {
      fs.mkdirSync(OUT, { recursive: true });
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL, acceptDownloads: true });
      const page = await ctx.newPage();
      const tag = `${role}-${sizeName}`;
      const snap = async (name, full = false) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, `fix-${name}-${tag}.png`), fullPage: full }); };
      const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };

      // UI 1: dashboard-style link (from is not a day start) -> one reading only; a day-start from -> picker only
      await go(`/incidents?state=all&from=${Date.now() - 7 * 86400_000 + 37 * 60_000}`);
      await snap('incidents-from-link');
      const dayStart = Date.UTC(2026, 10, 4, 17, 0, 0);
      await go(`/incidents?state=all&from=${dayStart}`);
      await snap('incidents-from-daystart');

      // UI 3 + P19: export buttons keep their width while "กำลังเตรียมไฟล์…"; the file has a readable Thai name
      await page.route('**/api/reports/readings.csv*', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
      await go('/history');
      await snap('history-export-idle');
      const csv = page.getByRole('link', { name: 'ส่งออก CSV' });
      const widthBefore = (await csv.boundingBox()).width;
      const pdfXBefore = (await page.getByRole('link', { name: 'ส่งออก PDF' }).boundingBox()).x;
      const dlPromise = page.waitForEvent('download');
      await csv.click();
      const busy = page.getByRole('link', { name: 'กำลังเตรียมไฟล์…' });
      await expect(busy).toBeVisible();
      await snap('history-export-preparing');
      expect(Math.abs((await busy.boundingBox()).width - widthBefore)).toBeLessThan(1);
      expect(Math.abs((await page.getByRole('link', { name: 'ส่งออก PDF' }).boundingBox()).x - pdfXBefore)).toBeLessThan(1);
      const dl = await dlPromise;
      expect(dl.suggestedFilename()).toMatch(/^ประวัติ-.+-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
      fs.writeFileSync(path.join(OUT, `fix-export-${tag}.csv`), fs.readFileSync(await dl.path()));
      fs.writeFileSync(path.join(OUT, `fix-export-${tag}.name.txt`), dl.suggestedFilename());
      await page.unroute('**/api/reports/readings.csv*');

      // centre page: the save buttons are always in place
      await go('/admin/rooms/1');
      await snap('centre', true);

      if (role === 'admin') {
        await go('/admin/rooms');
        await snap('rooms');
        await page.getByRole('button', { name: 'เพิ่มศูนย์ใหม่' }).click();
        await expect(page.getByRole('button', { name: 'ปิดฟอร์ม' })).toHaveCount(0);
        await snap('rooms-add-form-open', true);
      }

      // review item 3/4/5: rules page
      await go('/admin/rules');
      await snap('rules-resting', true);
      const gw = page.getByTestId('rule-card').filter({ hasText: 'Gateway ขาดการเชื่อมต่อ' });
      await gw.getByTestId('rule-advanced').locator('summary').click();
      await snap('rules-gateway-advanced', true);
      if (role === 'admin') {
        await gw.getByLabel('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)').fill('-5');
        await expect(gw.getByTestId('rule-summary')).not.toContainText(' - ');
        await snap('rules-gateway-invalid', true);
        await gw.getByLabel('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)').fill('120'); // leave the data as it was (never saved)
        const first = page.getByTestId('rule-card').first();
        await first.getByRole('spinbutton').first().fill('9');
        await snap('rules-edited', true);
      }
      await ctx.close();
    });
  }
}
