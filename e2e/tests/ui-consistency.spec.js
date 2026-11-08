import { test, expect } from '@playwright/test';
import { storageStateFor, seededIncidentId } from '../support.js';

// t18-ui-audit: the same entity/action/value looks and is named the same on every page; no page scrolls sideways.
const rawMac = /\b[0-9a-f]{12}\b/;
const noPageScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const PAGES = ['/', '/floorplan', '/history', '/incidents', '/admin/sensors', '/admin/rooms', '/admin/rooms/1', '/admin/rules',
  '/admin/system', '/admin/gateways', '/admin/audit', '/admin/users', '/admin/telegram'];

for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['mobile 390x844', { width: 390, height: 844 }]]) {
  test.describe(`${label} admin`, () => {
    test.use({ storageState: storageStateFor('admin'), viewport });

    test('no page scrolls sideways, no raw MAC, no English "Calibration"', async ({ page }) => {
      for (const url of [...PAGES, `/incidents/${seededIncidentId()}`, '/admin/sensors/1?tab=calibration']) {
        await page.goto(url);
        await page.waitForLoadState('networkidle');
        await expect(page.locator('main')).not.toBeEmpty();
        expect(await noPageScroll(page), `${url} scrolls sideways`).toBeLessThanOrEqual(0);
        const text = await page.locator('main').innerText();
        expect(text, url).not.toMatch(rawMac);
        expect(text, url).not.toMatch(/Calibration/);
      }
    });

    test('users: ปิดบัญชี is in the ⋯ menu, not next to รีเซ็ตรหัส; page title = menu name', async ({ page }) => {
      await page.goto('/admin/users');
      await expect(page.getByRole('heading', { level: 1, name: 'ผู้ใช้', exact: true })).toBeVisible();
      const row = page.getByRole('row').filter({ hasText: 'e2e_viewer' });
      await expect(row.getByRole('button', { name: 'รีเซ็ตรหัส' })).toBeVisible();
      await expect(row.getByRole('button', { name: 'ปิดบัญชี', exact: true })).toHaveCount(0);
      await row.getByRole('button', { name: 'เมนูเพิ่มเติม e2e_viewer' }).click();
      await expect(page.getByRole('menuitem', { name: 'ปิดบัญชี' })).toBeVisible();
    });

    test('centre: AC rows have แก้ไข + ⋯ menu (ปิดใช้ชั่วคราว), no red button beside แก้ไข', async ({ page }) => {
      await page.goto('/admin/rooms/1');
      const sec = page.locator('section', { has: page.getByRole('heading', { name: 'แอร์', level: 2, exact: true }) });
      const row = sec.getByRole('row').filter({ hasText: 'AC-1' });
      await expect(row.getByRole('button', { name: /^แก้ไข/ })).toBeVisible();
      await expect(row.getByRole('button', { name: /^ปิดใช้ AC-1/ })).toHaveCount(0);
      await row.getByRole('button', { name: 'เมนูเพิ่มเติม AC-1' }).click();
      await expect(page.getByRole('menuitem', { name: 'ปิดใช้ชั่วคราว' })).toBeVisible();
    });
  });
}

test.describe('staff', () => {
  test.use({ storageState: storageStateFor('staff'), viewport: { width: 1280, height: 800 } });
  test('centre page shows opening hours as text, not greyed form controls', async ({ page }) => {
    await page.goto('/admin/rooms/1');
    const hours = page.getByRole('table', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
    await expect(hours.getByRole('row', { name: /จันทร์/ })).toContainText('08:00–20:00');
    await expect(hours.locator('input')).toHaveCount(0);
  });
});
