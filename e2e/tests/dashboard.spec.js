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
