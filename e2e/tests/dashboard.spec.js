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
  // one status line for the sensors; when only incidents are open there is no bar (the KPI card says it, once)
  await expect(page.getByTestId('kpi').filter({ hasText: 'เซนเซอร์ออนไลน์' })).toContainText(/\d+\/\d+/, { timeout: 15_000 }); // summary loaded
  const bar = page.getByTestId('status-bar');
  if (await bar.count()) await expect(bar).toContainText(/ศูนย์ปกติ|เซนเซอร์/);
  await expect(page.getByText('เหตุการณ์ที่ยังไม่ปิด', { exact: true })).toHaveCount(1);
  await expect(page.getByTestId('role-badge')).toHaveText('ผู้ดูแลระบบ');
  await expect(page.getByText(/\(ผู้ดูแลระบบ\)/)).toHaveCount(0);
  // the latest-values table repeats the cards: collapsed until asked for
  await expect(page.getByText(/ตารางค่าล่าสุดของทุกเซนเซอร์/)).toBeVisible();
  await expect(page.getByRole('table')).toBeHidden();
});
