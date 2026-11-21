import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

// g4b-sensors-polish: phone cards without empty rows, calibration column only when needed, row menu anchored to its button.
let n = 0x10;
const nextMac = () => `A4:C1:38:E2:E2:${(n++).toString(16).toUpperCase()}`; // every test adds its own MAC
test.use({ storageState: storageStateFor('admin') });

async function addNeverReported(page, name) {
  await page.goto('/admin/sensors');
  const form = page.getByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await form.getByLabel('ชื่อเซนเซอร์').fill(name);
  await form.getByLabel('MAC').fill(nextMac());
  await form.getByLabel('ศูนย์').selectOption({ index: 1 });
  await form.getByRole('button', { name: 'บันทึกเซนเซอร์' }).click();
  await page.getByRole('button', { name: 'ข้ามไปก่อน (สอบเทียบภายหลังได้)' }).click();
}

test.describe('mobile 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a never-reported sensor card has no "-" rows; a reporting one keeps its values', async ({ page }) => {
    await addNeverReported(page, 'E2E การ์ดใหม่');
    const fresh = page.getByRole('row').filter({ hasText: 'E2E การ์ดใหม่' });
    await expect(fresh).toContainText('ยังไม่เคยส่งข้อมูล');
    for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) await expect(fresh.locator(`td[data-label="${l}"]`)).toBeHidden();
    await expect(fresh.locator('td[data-label="MAC"]')).toBeVisible();
    await expect(fresh.getByRole('button', { name: /^เมนูเพิ่มเติม/ })).toBeVisible();

    const live = page.getByRole('row').filter({ hasText: 'เซนเซอร์ 1' }).first();
    for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) await expect(live.locator(`td[data-label="${l}"]`)).toBeVisible();
    // latest value + battery + signal share one line (same vertical position, or at most two lines on a narrow phone)
    const tops = await live.locator('td.metric').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBeLessThanOrEqual(2);
    // a bare "88%" next to the temperature reads as humidity: the battery keeps a short label on the phone card
    const before = (l) => live.locator(`td[data-label="${l}"]`).evaluate((e) => getComputedStyle(e, '::before').content);
    expect(await before('แบตเตอรี่')).toBe('"แบต"');
    expect(await before('ค่าล่าสุด')).toBe('none');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });

  test('centre page: the same never-reported card has no empty value rows', async ({ page }) => {
    await addNeverReported(page, 'E2E การ์ดศูนย์');
    await page.goto('/admin/rooms/1');
    const fresh = page.getByRole('row').filter({ hasText: 'E2E การ์ดศูนย์' });
    await expect(fresh).toBeVisible();
    for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) await expect(fresh.locator(`td[data-label="${l}"]`)).toBeHidden();
  });
});

test('desktop: the table keeps its value columns (a "-" stays in a cell, never dropped)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await addNeverReported(page, 'E2E แถวเดสก์ท็อป');
  const fresh = page.getByRole('row').filter({ hasText: 'E2E แถวเดสก์ท็อป' });
  for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) await expect(fresh.locator(`td[data-label="${l}"]`)).toHaveText('-');
});

for (const [label, viewport] of [['mobile 390x844', { width: 390, height: 844 }], ['desktop 1280x800', { width: 1280, height: 800 }]]) {
  test.describe(`row menu ${label}`, () => {
    test.use({ viewport });

    test('the ⋯ menu of the first and last row is anchored to its button and fully inside the viewport', async ({ page }) => {
      await page.goto('/admin/sensors');
      const rows = page.locator('table.sensor-cards tbody tr');
      await expect(rows.first()).toBeVisible();
      for (const which of ['first', 'last']) {
        const row = which === 'first' ? rows.first() : rows.last();
        await row.scrollIntoViewIfNeeded();
        const button = row.getByRole('button', { name: /^เมนูเพิ่มเติม/ });
        await button.scrollIntoViewIfNeeded();
        await button.click();
        const menu = page.getByRole('menu');
        await expect(menu).toBeVisible();
        // the rows can still be reloading when the menu opens (latest values arrive): the popup follows its button, so measure
        // both together until they agree instead of trusting one early snapshot
        await expect
          .poll(async () => {
            const b = await button.boundingBox();
            const m = await menu.boundingBox();
            if (!b || !m) return 'no box';
            if (m.x < 0 || m.y < 0 || m.x + m.width > viewport.width || m.y + m.height > viewport.height) return 'outside the viewport';
            // right edges aligned with the button, directly below it or directly above it
            if (Math.abs(m.x + m.width - (b.x + b.width)) > 1.5) return 'not right-aligned';
            const below = Math.abs(m.y - (b.y + b.height));
            const above = Math.abs(m.y + m.height - b.y);
            return Math.min(below, above) <= 8 ? 'ok' : `${Math.min(below, above)} px away`;
          }, { timeout: 3000 })
          .toBe('ok');
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
      }
      // no scrollbar inside the table wrapper, no sideways page scroll
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });
  });
}
