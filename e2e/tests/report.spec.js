import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('staff') });

test('staff can export a PDF report', async ({ page }) => {
  await page.goto('/history');
  const link = page.getByRole('link', { name: 'ส่งออก PDF' });
  await expect(link).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
});
