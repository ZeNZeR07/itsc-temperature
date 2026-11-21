import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// b8-temp-hours (not part of the normal e2e run):  npx playwright test -c e2e/screenshots.config.js b8-temp-hours
// The rules page now says the temperature rule is checked only while the centre is open.
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\b8-temp-hours`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

test('b8 rules page screenshots', async ({ browser }) => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const role of ['admin', 'staff']) {
    for (const [sz, viewport] of Object.entries(SIZES)) {
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
      const page = await ctx.newPage();
      await page.goto('/admin/rules');
      const summary = page.getByTestId('rule-summary').first();
      await expect(summary).toContainText('ตรวจเฉพาะในเวลาเปิดศูนย์');
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(OUT, `${role}-${sz}-rules.png`), fullPage: true });
      const noScroll = await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth);
      expect(noScroll).toBe(true);
      await ctx.close();
    }
  }
});
