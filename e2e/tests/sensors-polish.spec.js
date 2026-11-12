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
