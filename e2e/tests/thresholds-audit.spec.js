import { test, expect } from '@playwright/test';
import { pickThaiDate, storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });
test.describe.configure({ mode: 'serial' });

test('admin edits the temperature range; rules page and dashboard show the new range, then it is restored', async ({ page }) => {
  await page.goto('/admin/rules');
  const card = page.getByTestId('thresholds-card');
  await expect(card).toContainText('18.0–26.0 °C');
  try {
    await card.getByLabel('อุณหภูมิต่ำสุด (°C)').fill('20');
    await card.getByLabel('อุณหภูมิสูงสุด (°C)').fill('24');
    await card.getByRole('button', { name: 'บันทึกเกณฑ์อุณหภูมิ' }).click();
    await expect(card).toContainText('20.0–24.0 °C');

    // a bad range is rejected client-side and nothing changes
    await card.getByLabel('อุณหภูมิต่ำสุด (°C)').fill('30');
    await card.getByRole('button', { name: 'บันทึกเกณฑ์อุณหภูมิ' }).click();
    await expect(card.getByText(/ต้องน้อยกว่าอุณหภูมิสูงสุด/)).toBeVisible();
    await expect(card.getByText('ปัจจุบัน')).toContainText('20.0–24.0 °C');

    await page.goto('/');
    await expect(page.getByText('เกณฑ์ 20.0–24.0 °C')).toBeVisible();
  } finally {
    await page.goto('/admin/rules');
    const c = page.getByTestId('thresholds-card');
    await c.getByLabel('อุณหภูมิต่ำสุด (°C)').fill('18');
    await c.getByLabel('อุณหภูมิสูงสุด (°C)').fill('26');
    await c.getByRole('button', { name: 'บันทึกเกณฑ์อุณหภูมิ' }).click();
    await expect(c).toContainText('18.0–26.0 °C');
  }
});

test('audit log shows the threshold change and the action filter narrows the table', async ({ page }) => {
  await page.goto('/admin/audit');
  await expect(page.getByRole('table')).toBeVisible();
  const rows = page.getByRole('table').getByRole('row');
  const before = await rows.count();

  await page.getByLabel('การกระทำ').selectOption('settings.thresholds');
  await expect(page.getByRole('table').locator('tbody tr').first()).toContainText('แก้ไขเกณฑ์อุณหภูมิ');
  const filtered = page.getByRole('table').locator('tbody tr');
  const n = await filtered.count();
  expect(n).toBeGreaterThanOrEqual(2); // the edit and the restore from the previous test
  expect(n).toBeLessThan(before - 1); // fewer rows than the unfiltered log
  for (let i = 0; i < n; i++) await expect(filtered.nth(i)).toContainText('แก้ไขเกณฑ์อุณหภูมิ');

  await page.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
  await expect(page.getByLabel('การกระทำ')).toHaveValue('');
});

test('audit log: an end date before the start date shows a message instead of stale rows', async ({ page }) => {
  await page.goto('/admin/audit');
  await expect(page.getByRole('table')).toBeVisible();
  await pickThaiDate(page, 'ตั้งแต่วันที่', '2026-11-05');
  await pickThaiDate(page, 'ถึงวันที่', '2026-11-01');
  await expect(page.getByText('ตัวกรองไม่ถูกต้อง')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
});
