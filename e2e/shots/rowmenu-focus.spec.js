import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// "⋯" menu highlight check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js rowmenu-focus
// A mouse-opened menu must show no highlighted item; hover and keyboard focus use the same colour.
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\rowmenu-focus`;
// runs in the browser: reach getComputedStyle through the element's window (no browser globals in this Node file)
const bg = (loc) => loc.evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).backgroundColor);

for (const [page_, url] of [['sensors', '/admin/sensors'], ['centre', '/admin/rooms/1'], ['gateways', '/admin/gateways'], ['users', '/admin/users']]) {
  test(`rowmenu highlight ${page_}`, async ({ browser }) => {
    fs.mkdirSync(OUT, { recursive: true });
    const ctx = await browser.newContext({ storageState: storageStateFor('admin'), viewport: { width: 1280, height: 800 }, locale: 'th-TH' });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}${url}`);
    await page.waitForLoadState('networkidle').catch(() => {});
    const buttons = page.locator('button[aria-haspopup="menu"]');
    test.skip((await buttons.count()) === 0, 'no row menu on this page');
    const btn = buttons.last();

    // 1) mouse open: no item highlighted, all items the same colour
    await btn.click();
    const items = page.getByRole('menuitem');
    await page.mouse.move(5, 5); // pointer away from the popup
    const colours = await Promise.all((await items.all()).map(bg));
    await page.screenshot({ path: path.join(OUT, `${page_}-mouse-open.png`) });
    expect(new Set(colours).size).toBe(1);

    // 2) hover the second item: only that one changes
    if (colours.length > 1) {
      await items.nth(1).hover();
      const hovered = await bg(items.nth(1));
      expect(hovered).not.toBe(colours[0]);
      expect(await bg(items.nth(0))).toBe(colours[0]);
      await page.screenshot({ path: path.join(OUT, `${page_}-hover.png`) });
      const hoverColour = hovered;

      // 3) keyboard open: first item highlighted with the SAME colour as hover
      await page.keyboard.press('Escape');
      await btn.focus();
      await page.mouse.move(5, 5);
      await page.keyboard.press('Enter');
      await expect(items.first()).toBeFocused();
      expect(await bg(items.first())).toBe(hoverColour);
      await page.screenshot({ path: path.join(OUT, `${page_}-keyboard-open.png`) });
    }
    await ctx.close();
  });
}
