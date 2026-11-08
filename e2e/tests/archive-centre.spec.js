import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

const NAME = 'E2E ศูนย์ลบทดสอบ';

// t11-archive-centre: create a centre, delete (archive) it by typing its name, see it leave the centre picker; there is no restore.
test('admin archives a centre (typing its name), it leaves the picker and cannot be restored', async ({ page }) => {
  await page.goto('/admin/rooms');
  await page.getByRole('button', { name: 'เพิ่มศูนย์ใหม่' }).click();
  const form = page.getByRole('form', { name: 'เพิ่มศูนย์ใหม่' });
  await form.getByLabel('ชื่อศูนย์').fill(NAME);
  await form.getByLabel('กว้าง (ม.)').fill('5');
  await form.getByLabel('ลึก (ม.)').fill('4');
  await form.getByRole('button', { name: 'เพิ่มศูนย์' }).click();
  await expect(page.getByRole('heading', { name: NAME, level: 1 })).toBeVisible();

  // it is in the dashboard centre picker
  await page.goto('/');
  await expect(page.getByRole('combobox', { name: 'เลือกศูนย์' }).locator('option', { hasText: NAME })).toHaveCount(1);

  // delete: confirm stays disabled until the exact name is typed
  await page.goto('/admin/rooms');
  await page.getByRole('link', { name: `ตั้งค่า ${NAME}` }).click();
  await page.getByRole('button', { name: 'ลบศูนย์', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'ยืนยันลบศูนย์' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('พิมพ์ชื่อศูนย์เพื่อยืนยัน').fill(NAME.slice(0, -1));
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('พิมพ์ชื่อศูนย์เพื่อยืนยัน').fill(NAME);
  await confirm.click();
  await expect(page).toHaveURL(/\/admin\/rooms$/);
  await expect(page.getByText('ลบศูนย์แล้ว', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: NAME, level: 2 })).toHaveCount(0);

  // gone from the picker
  await page.goto('/');
  await expect(page.getByRole('combobox', { name: 'เลือกศูนย์' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'เลือกศูนย์' }).locator('option', { hasText: NAME })).toHaveCount(0);

  // no restore: the centre list has no deleted-centres section, and the centre stays out of the picker
  await page.goto('/admin/rooms');
  await expect(page.getByRole('list', { name: 'รายการศูนย์' })).toBeVisible();
  await expect(page.getByText(/ศูนย์ที่ลบแล้ว/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /กู้คืน/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: NAME, level: 2 })).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByRole('combobox', { name: 'เลือกศูนย์' }).locator('option', { hasText: NAME })).toHaveCount(0);
});
