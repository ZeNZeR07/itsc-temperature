import { test, expect } from '@playwright/test';
import { seededIncidentId, storageStateFor } from '../support.js';

// The viewer check runs first, while the incident is still open (buttons would exist for staff).
test.describe('viewer', () => {
  test.use({ storageState: storageStateFor('viewer') });

  test('does not see the action buttons', async ({ page }) => {
    await page.goto(`/incidents/${seededIncidentId()}`);
    await expect(page.getByTestId('state')).toHaveText('เปิดอยู่');
    await expect(page.getByRole('button', { name: 'แจ้งช่าง' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'ซ่อมแล้ว' })).toHaveCount(0);
  });
});

test.describe('staff', () => {
  test.use({ storageState: storageStateFor('staff') });

  test('request technician then mark repaired', async ({ page }) => {
    await page.goto(`/incidents/${seededIncidentId()}`);
    await page.getByRole('button', { name: 'แจ้งช่าง' }).click();
    await expect(page.getByTestId('state')).toHaveText('แจ้งช่างแล้ว');
    await page.getByRole('button', { name: 'ซ่อมแล้ว' }).click();
    await expect(page.getByTestId('state')).toHaveText('ซ่อมแล้ว');
  });
});
