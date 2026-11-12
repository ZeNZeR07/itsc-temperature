import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

test('admin adds a sensor by name + MAC + centre, skips calibration, then finds it in the list', async ({ page }) => {
  await page.goto('/admin/sensors');
  const form = page.getByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await form.getByLabel('ชื่อเซนเซอร์').fill('E2E หน้าต่าง');
  await form.getByLabel('MAC').fill('A4:C1:38:E2:E2:01');
  await form.getByLabel('ศูนย์').selectOption({ index: 1 });
  await form.getByRole('button', { name: 'บันทึกเซนเซอร์' }).click();

  await expect(page.getByText('สอบเทียบตอนนี้หรือไม่?')).toBeVisible();
  await page.getByRole('button', { name: 'ข้ามไปก่อน (สอบเทียบภายหลังได้)' }).click();

  const row = page.getByRole('row').filter({ hasText: 'E2E หน้าต่าง' });
  await expect(row).toContainText('a4:c1:38:e2:e2:01');
  await expect(row).not.toContainText('ยังไม่สอบเทียบ'); // an uncalibrated row shows just "-"
  await expect(page.getByRole('columnheader', { name: 'สอบเทียบ' })).toHaveCount(0); // nothing calibrated in the list: no column of dashes

  await row.getByRole('link', { name: 'E2E หน้าต่าง', exact: true }).click();
  await page.getByRole('tab', { name: 'ข้อมูลดิบ' }).click();
  await expect(page.getByText('ยังไม่มีข้อมูลในช่วงนี้')).toBeVisible();
  await page.getByRole('tab', { name: 'สอบเทียบ' }).click();
  // a just-added MAC has sent nothing yet, so calibration explains why it must wait
  await expect(page.getByText(/ยังไม่ได้รับข้อมูลจากเซนเซอร์นี้/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'เริ่มสอบเทียบ' })).toBeDisabled();
});

test('old /calibration address opens the sensor page', async ({ page }) => {
  await page.goto('/calibration');
  await expect(page).toHaveURL(/\/admin\/sensors$/);
  await expect(page.getByRole('heading', { name: 'เซนเซอร์', exact: true })).toBeVisible();
});
