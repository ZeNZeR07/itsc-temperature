import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

test('three sensor cards show a live °C value within 15 seconds', async ({ page }) => {
  await page.goto('/');
  const cards = page.getByTestId('sensor-card');
  await expect(cards).toHaveCount(3, { timeout: 15_000 });
  for (let i = 0; i < 3; i++) {
    await expect(cards.nth(i)).toContainText(/\d+(\.\d+)?\s*°C/, { timeout: 15_000 });
  }
});

test('overview has one status line on top and the role is a badge in the header, not "(ผู้ดูแลระบบ)" after the name', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('status-bar')).toContainText(/ศูนย์ปกติ|เซนเซอร์|เหตุการณ์ยังไม่ปิด/);
  await expect(page.getByTestId('role-badge')).toHaveText('ผู้ดูแลระบบ');
  await expect(page.getByText(/\(ผู้ดูแลระบบ\)/)).toHaveCount(0);
  // the latest-values table repeats the cards: collapsed until asked for
  await expect(page.getByText(/ตารางค่าล่าสุดของทุกเซนเซอร์/)).toBeVisible();
  await expect(page.getByRole('table')).toBeHidden();
});
