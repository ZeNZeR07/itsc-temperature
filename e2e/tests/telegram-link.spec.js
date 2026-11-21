import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

// g1-false-alerts part 2: the Telegram page shows the address used in the message links and warns while it is localhost
// (the e2e server runs with PUBLIC_BASE_URL=http://localhost:3999).
test.describe('admin', () => {
  test.use({ storageState: storageStateFor('admin') });

  test('shows the base URL of the links and the localhost warning', async ({ page }) => {
    await page.goto('/admin/telegram');
    await expect(page.getByTestId('base-url')).toHaveText('http://localhost:3999');
    await expect(page.getByTestId('local-link-warning')).toContainText('เปิดจากมือถือไม่ได้');
    // g7: the fix is a choice on this page, not an .env edit
    await expect(page.getByText('PUBLIC_BASE_URL', { exact: false })).toHaveCount(0);
    await expect(page.getByTestId('local-link-fix')).toContainText('เลือกที่อยู่ของเครื่อง server');
  });

  test('no warning when PUBLIC_BASE_URL is an address a phone can reach', async ({ page }) => {
    await page.route('**/api/notifier/settings', async (route) => {
      const r = await route.fetch();
      await route.fulfill({ response: r, json: { ...(await r.json()), effectiveBaseUrl: 'http://192.168.137.1:5173', baseUrlIsLocal: false } });
    });
    await page.goto('/admin/telegram');
    await expect(page.getByTestId('base-url')).toHaveText('http://192.168.137.1:5173');
    await expect(page.getByTestId('local-link-warning')).toHaveCount(0);
  });
});

test.describe('staff', () => {
  test.use({ storageState: storageStateFor('staff') });

  test('cannot open the page or read the settings (403)', async ({ page }) => {
    await page.goto('/admin/telegram');
    await expect(page.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeVisible();
    const r = await page.request.get('/api/notifier/settings');
    expect(r.status()).toBe(403);
  });
});
