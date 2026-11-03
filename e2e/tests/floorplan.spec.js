import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

test('admin can toggle 2D/3D and 2D shows 4 AC pins and 3 sensor pins', async ({ page }) => {
  await page.goto('/floorplan');
  const btn2d = page.getByRole('button', { name: '2D', exact: true });
  const btn3d = page.getByRole('button', { name: '3D', exact: true });

  await expect(btn2d).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ac-pin')).toHaveCount(4);
  await expect(page.getByTestId('sensor-pin')).toHaveCount(3);

  await btn3d.click();
  await expect(btn3d).toHaveAttribute('aria-pressed', 'true');
  await expect(btn2d).toHaveAttribute('aria-pressed', 'false');

  await btn2d.click();
  await expect(btn2d).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ac-pin')).toHaveCount(4);
  await expect(page.getByTestId('sensor-pin')).toHaveCount(3);
});

test('3D view labels every AC unit (AC-1..AC-4), not just the later ones', async ({ page }) => {
  await page.goto('/floorplan');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.locator('canvas')).toBeVisible();
  for (const code of ['AC-1', 'AC-2', 'AC-3', 'AC-4']) {
    await expect(page.getByText(new RegExp(`^${code}\\s`)), `${code} label`).toBeVisible();
  }
});