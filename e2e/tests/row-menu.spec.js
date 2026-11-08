import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// t19: the "⋯" row menu is rendered in a portal with fixed positioning. Opening the menu of the LAST row must not create a
// scrollbar inside the table wrapper, hide the header or cut a row, and the popup must be fully inside the viewport.
const PAGES = [
  ['/admin/sensors', 'sensors'],
  ['/admin/rooms/1', 'centre sensors + ACs'],
  ['/admin/gateways', 'gateways'],
  ['/admin/users', 'users'],
];

// the nearest ancestor that can clip/scroll (overflow not visible), else the table itself
const wrapperInfo = (table) => {
  let el = table.parentElement;
  while (el && el !== document.body) {
    const o = getComputedStyle(el);
    if (o.overflowX !== 'visible' || o.overflowY !== 'visible') break;
    el = el.parentElement;
  }
  const w = el && el !== document.body ? el : table;
  const head = table.querySelector('thead');
  const hr = head ? head.getBoundingClientRect() : null;
  const wr = w.getBoundingClientRect();
  return {
    scrollH: w.scrollHeight,
    clientH: w.clientHeight,
    headVisible: !head || getComputedStyle(head).display === 'none' || (hr.height > 0 && hr.top >= wr.top - 1),
    headShown: !!head && getComputedStyle(head).display !== 'none',
  };
};

async function fixtures(request) {
  // a long list, so the last row is far down and (on mobile) the cards are many
  const headers = { Origin: BASE_URL };
  for (let i = 0; i < 6; i += 1) {
    await request.post(`${BASE_URL}/api/gateways`, { headers, data: { topic: `rowmenu_gw_${i}`, name: `rowmenu ${i}` } }).catch(() => {});
  }
}

for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['mobile 390x844', { width: 390, height: 844 }]]) {
  test.describe(`${label} admin`, () => {
    test.use({ storageState: storageStateFor('admin'), viewport });

    test.beforeAll(async ({ playwright }) => {
      const ctx = await playwright.request.newContext({ storageState: storageStateFor('admin') });
      await fixtures(ctx);
      await ctx.dispose();
    });

    for (const [url, name] of PAGES) {
      test(`${name}: the last row's ⋯ menu neither scrolls the table nor hides its header, and fits the viewport`, async ({ page }) => {
        await page.goto(url);
        await page.waitForLoadState('networkidle');
        const tables = page.locator('table').filter({ has: page.locator('[aria-haspopup="menu"]') });
        const n = await tables.count();
        expect(n, `${url} has a table with ⋯ menus`).toBeGreaterThan(0);
        for (let i = 0; i < n; i += 1) {
          const table = tables.nth(i);
          const buttons = table.locator('tbody [aria-haspopup="menu"]');
          for (const which of ['last', 'first']) {
            const btn = which === 'last' ? buttons.last() : buttons.first();
            await btn.scrollIntoViewIfNeeded();
            const before = await table.evaluate(wrapperInfo);
            await btn.click();
            const menu = page.getByRole('menu');
            await expect(menu).toBeVisible();
            // portal: not inside the table
            await expect(table.locator('[role="menu"]')).toHaveCount(0);
            const after = await table.evaluate(wrapperInfo);
            expect(after.scrollH, `${url} table ${i} ${which}: wrapper got a vertical scroll`).toBe(after.clientH);
            expect(after.scrollH).toBe(before.scrollH);
            expect(after.headVisible, `${url} table ${i} ${which}: header hidden`).toBe(true);
            const box = await menu.boundingBox();
            const vp = page.viewportSize();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
            expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
            // it sits next to its button
            const bb = await btn.boundingBox();
            const near = box.y >= bb.y + bb.height - 2 ? box.y - (bb.y + bb.height) : bb.y - (box.y + box.height);
            expect(Math.abs(near)).toBeLessThan(12);
            await page.keyboard.press('Escape');
            await expect(menu).toHaveCount(0);
            await expect(btn).toBeFocused();
          }
        }
      });
    }

    test('the menu closes when the page scrolls and when another outside area is clicked', async ({ page }) => {
      await page.goto('/admin/users');
      await page.evaluate(() => { document.body.style.minHeight = '3000px'; }); // make sure the page can scroll
      const btn = page.locator('tbody [aria-haspopup="menu"]').first();
      await btn.click();
      await expect(page.getByRole('menu')).toBeVisible();
      await page.mouse.wheel(0, 200);
      await expect(page.getByRole('menu')).toHaveCount(0);
      await btn.click();
      await page.locator('h1').click();
      await expect(page.getByRole('menu')).toHaveCount(0);
    });

    test('keyboard: ArrowDown opens, arrows move between items, Escape closes and returns focus', async ({ page }) => {
      await page.goto('/admin/gateways');
      const btn = page.locator('tbody [aria-haspopup="menu"]').first();
      await btn.focus();
      await page.keyboard.press('ArrowDown');
      const items = page.getByRole('menuitem');
      await expect(items.first()).toBeFocused();
      if ((await items.count()) > 1) {
        await page.keyboard.press('ArrowDown');
        await expect(items.nth(1)).toBeFocused();
      }
      await page.keyboard.press('Escape');
      await expect(btn).toBeFocused();
    });
  });
}
