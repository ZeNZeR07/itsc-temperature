import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

// t15-sensor-page-polish: the sensor list and the centre page's sensor section are compact, consistent and
// free of per-row explanation text; deleting lives only on the detail page.
const HELP = [/พักเซนเซอร์ที่แบตหมด/, /ใช้เมื่อทิ้งไปแล้ว/, /แก้ชื่อในช่อง/];
const noPageScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['mobile 390x844', { width: 390, height: 844 }]]) {
  test.describe(label, () => {
    test.use({ storageState: storageStateFor('admin'), viewport });

    test('sensor list: signal label, no help text in rows, no delete button, MAC placeholder is a pattern', async ({ page }) => {
      await page.goto('/admin/sensors');
      const row = page.getByRole('row').filter({ hasText: 'เซนเซอร์ 1' });
      await expect(row).toBeVisible();
      // the simulator sends RSSI: "ดี|พอใช้|อ่อน (-NN dBm)"
      await expect(row.locator('[data-level]')).toContainText(/(ดี|พอใช้|อ่อน) \(-\d+ dBm\)/);
      for (const h of HELP) await expect(page.getByRole('table')).not.toContainText(h);
      await expect(page.getByRole('button', { name: /ลบเซนเซอร์/ })).toHaveCount(0);
      await expect(row.getByRole('button')).toHaveCount(1);
      await expect(page.getByRole('form', { name: 'เพิ่มเซนเซอร์' }).getByLabel('MAC')).toHaveAttribute('placeholder', 'เช่น A4:C1:38:XX:XX:XX');
      expect(await noPageScroll(page)).toBeLessThanOrEqual(0);
    });

    test('centre page sensors: name links to the detail page, MAC formatted, one primary button + menu, no delete', async ({ page }) => {
      await page.goto('/admin/rooms/1');
      const sec = page.locator('section', { has: page.getByRole('heading', { name: 'เซนเซอร์ของศูนย์', level: 2 }) });
      const row = sec.getByRole('row').filter({ hasText: 'เซนเซอร์ 1' });
      await expect(row.getByRole('link', { name: 'เซนเซอร์ 1', exact: true })).toHaveAttribute('href', /\/admin\/sensors\/\d+$/);
      await expect(sec.getByRole('textbox')).toHaveCount(0);
      if (viewport.width > 640) await expect(row).toContainText('a4:c1:38:41:67:e1');
      await expect(sec).not.toContainText('a4c1384167e1');
      for (const h of HELP) await expect(sec).not.toContainText(h);
      await expect(sec.getByRole('button', { name: /ลบเซนเซอร์/ })).toHaveCount(0);
      await expect(row.getByRole('link', { name: /^(วาง|ย้าย)บนผัง/ })).toBeVisible();
      // settle first: web fonts / late requests re-flow the page, and a popup opened in the middle of that is closed by the
      // scroll event of the reflow (a load race of the test, not a menu bug)
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => globalThis.document.fonts.ready);
      await row.getByRole('button', { name: /^เมนูเพิ่มเติม/ }).click();
      const menu = page.getByRole('menu');
      for (const item of ['สอบเทียบ', 'ข้อมูลดิบ', 'ปิดใช้ชั่วคราว', 'ย้ายออกจากศูนย์']) await expect(menu.getByRole('menuitem', { name: item })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: /ลบ/ })).toHaveCount(0);
      expect(await noPageScroll(page)).toBeLessThanOrEqual(0);
    });

    test('sensor detail page: delete lives in a separate danger zone', async ({ page }) => {
      await page.goto('/admin/sensors');
      await page.getByRole('row').filter({ hasText: 'เซนเซอร์ 1' }).getByRole('link', { name: 'เซนเซอร์ 1', exact: true }).click();
      const zone = page.getByRole('region', { name: 'ลบเซนเซอร์' });
      await expect(zone).toBeVisible();
      await expect(zone.getByRole('button', { name: /^ลบเซนเซอร์/ })).toBeVisible();
      // the facts box shows the latest battery and signal like the list does
      await expect(page.locator('dl').filter({ hasText: 'แบตเตอรี่' }).locator('[data-level]')).toContainText(/(ดี|พอใช้|อ่อน) \(-\d+ dBm\)/);
      await expect(page.getByRole('region', { name: 'เปิด/ปิดใช้เซนเซอร์' }).getByRole('button', { name: /ปิดใช้ชั่วคราว/ })).toBeVisible();
    });
  });
}

test.describe('mobile long name', () => {
  test.use({ storageState: storageStateFor('admin'), viewport: { width: 390, height: 844 } });
  test('centre page card: a very long sensor name is truncated, the page does not scroll sideways', async ({ page }) => {
    await page.goto('/admin/rooms/1');
    const h = { Origin: 'http://localhost:3999' };
    const name = 'เซนเซอร์หลังตู้แร็คแถวที่สาม ฝั่งทิศเหนือใต้ช่องลม (ยาวมาก)';
    const res = await page.request.post('/api/sensors', { data: { name, mac: 'a4c1380000f1', roomId: 1 }, headers: h });
    expect(res.ok()).toBe(true);
    const { sensor } = await res.json();
    try {
      await page.reload();
      await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
      expect(await noPageScroll(page)).toBeLessThanOrEqual(0);
    } finally {
      await page.request.delete(`/api/sensors/${sensor.id}`, { headers: h });
    }
  });
});

test.describe('staff', () => {
  test.use({ storageState: storageStateFor('staff') });
  test('staff sees the same lists with no edit action (only the read-only ⋯ menu)', async ({ page }) => {
    await page.goto('/admin/sensors');
    const row = page.getByRole('row').filter({ hasText: 'เซนเซอร์ 1' });
    await expect(row).toBeVisible();
    await expect(row.getByRole('link', { name: /บนผัง/ })).toHaveCount(0);
    await row.getByRole('button', { name: /^เมนูเพิ่มเติม/ }).click();
    await expect(page.getByRole('menuitem', { name: 'ประวัติสอบเทียบ' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /ปิดใช้|เปิดใช้/ })).toHaveCount(0);
    await expect(row.getByRole('link', { name: 'เซนเซอร์ 1', exact: true })).toBeVisible();
  });
});
