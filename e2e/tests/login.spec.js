import { test, expect } from '@playwright/test';
import { ACCOUNTS } from '../support.js';

test('wrong password shows a Thai error', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('ชื่อผู้ใช้').fill(ACCOUNTS.admin.username);
  await page.getByLabel('รหัสผ่าน').fill('definitely-wrong-password');
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await expect(page.getByRole('alert')).toHaveText('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
});

test('correct login lands on the Dashboard', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('ชื่อผู้ใช้').fill(ACCOUNTS.admin.username);
  await page.getByLabel('รหัสผ่าน').fill(ACCOUNTS.admin.password);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await expect(page.getByTestId('sensor-card').first()).toBeVisible();
  await expect(page.getByLabel('ชื่อผู้ใช้')).toHaveCount(0);
});
