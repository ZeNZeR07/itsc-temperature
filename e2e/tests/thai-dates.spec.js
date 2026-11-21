import { test, expect } from '@playwright/test';
import { pickThaiDate, storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('staff') });

test('history: dates are Thai pickers (day, Thai month, B.E. year), never the browser mm/dd/yyyy input', async ({ page }) => {
  await page.goto('/history');
  await expect(page.getByLabel('วันที่เริ่ม', { exact: true })).toBeVisible();
  await expect(page.locator('input[type="date"]')).toHaveCount(0);
  await expect(page.getByLabel('วันที่เริ่ม', { exact: true })).toHaveText(/^\d{1,2} \S+ 25\d\d$/);

  await pickThaiDate(page, 'วันที่เริ่ม', '2026-11-01');
  await pickThaiDate(page, 'วันที่สิ้นสุด', '2026-11-09');
  await expect(page.getByLabel('วันที่เริ่ม', { exact: true })).toHaveText('1 พ.ย. 2569');
  await expect(page.getByLabel('วันที่สิ้นสุด', { exact: true })).toHaveText('9 พ.ย. 2569');
  await expect(page.getByText('ช่วงที่เลือก: 1 พ.ย. 2569 – 9 พ.ย. 2569 (9 วัน)')).toBeVisible();

  // quick ranges still drive the same fields
  await page.getByRole('button', { name: '7 วัน' }).click();
  await expect(page.getByRole('button', { name: '7 วัน' })).toHaveAttribute('aria-pressed', 'true');
});

test('incidents: Thai date filters narrow the list and can be cleared', async ({ page }) => {
  await page.goto('/incidents?state=all');
  await expect(page.locator('input[type="date"]')).toHaveCount(0);
  await pickThaiDate(page, 'ตั้งแต่วันที่', '2027-12-31'); // far future: nothing opened that late
  await expect(page.getByText('ไม่พบเหตุการณ์ตามตัวกรองนี้')).toBeVisible();
  await page.getByLabel('ตั้งแต่วันที่', { exact: true }).click();
  await page.getByRole('button', { name: 'ล้าง' }).click();
  await expect(page.getByLabel('ตั้งแต่วันที่', { exact: true })).toHaveText('เลือกวันที่');
  await expect(page.getByRole('table').first()).toBeVisible();
});

test('the calendar popup stays inside a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/history');
  await page.getByLabel('วันที่สิ้นสุด', { exact: true }).click();
  const box = await page.getByRole('dialog', { name: 'เลือกวันที่' }).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});
