import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

const NAME = 'E2E ศูนย์ลบทดสอบ';

// t11-archive-centre: create a centre, delete (archive) it by typing its name, see it leave the centre picker, restore it.
test('admin archives a centre (typing its name), it leaves the picker, then restores it', async ({ page }) => {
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
  await expect(page.getByRole('combobox', { name: 'เลือกห้อง' }).locator('option', { hasText: NAME })).toHaveCount(1);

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
  await expect(page.getByText('ลบศูนย์แล้ว (กู้คืนได้ที่ ศูนย์ที่ลบแล้ว)')).toBeVisible();
  await expect(page.getByRole('heading', { name: NAME, level: 2 })).toHaveCount(0);

  // gone from the picker
  await page.goto('/');
  await expect(page.getByRole('combobox', { name: 'เลือกห้อง' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'เลือกห้อง' }).locator('option', { hasText: NAME })).toHaveCount(0);

  // restore from the deleted list
  await page.goto('/admin/rooms');
  await page.getByRole('button', { name: /ศูนย์ที่ลบแล้ว/ }).click();
  await page.getByRole('button', { name: `กู้คืน ${NAME}` }).click();
  await expect(page.getByText('กู้คืนศูนย์แล้ว — ผูกเซนเซอร์ใหม่ที่หน้าเซนเซอร์')).toBeVisible();
  await expect(page.getByRole('heading', { name: NAME, level: 2 })).toBeVisible();

  await page.goto('/');
  await expect(page.getByRole('combobox', { name: 'เลือกห้อง' }).locator('option', { hasText: NAME })).toHaveCount(1);
});
