import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

// t17-system-status: backup status survives a restart, the gateway card links to the gateway page, and the cards keep their places.
test.describe('admin', () => {
  test.use({ storageState: storageStateFor('admin') });

  test('status page shows the backup that already exists (no "ยังไม่มี"), then "Backup ตอนนี้" adds one', async ({ page }) => {
    await page.goto('/admin/system');
    const backup = page.getByTestId('status-card').filter({ has: page.getByRole('heading', { name: /Backup และ snapshot/ }) });
    await expect(backup).toContainText('Backup ล่าสุด:');
    await expect(backup).not.toContainText('ยังไม่มี');
    await expect(backup).toHaveAttribute('data-level', 'ok');
    await expect(backup).toContainText('เก็บไว้ 1 ไฟล์');
    await backup.getByRole('button', { name: 'Backup ตอนนี้' }).click();
    await expect(backup).toContainText('เก็บไว้ 2 ไฟล์');
    const audit = await (await page.request.get('/api/audit?limit=20&action=system.backup')).json();
    expect(audit.entries.length).toBeGreaterThan(0);
  });

  test('the gateway card links to /admin/gateways which lists the simulator gateway', async ({ page }) => {
    await page.goto('/admin/system');
    await expect(page.getByTestId('status-card')).toHaveCount(6);
    const titles = await page.getByTestId('status-card').locator('h2').allInnerTexts();
    ['MQTT', 'Gateway', 'ฐานข้อมูล', 'การเขียนข้อมูล', 'Telegram', 'Backup และ snapshot'].forEach((t, i) => expect(titles[i]).toContain(t));
    const card = page.getByTestId('status-card').filter({ has: page.getByRole('heading', { name: /^Gateway/ }) });
    await expect(card.getByRole('button')).toHaveCount(0);
    await card.getByRole('link', { name: /จัดการ gateway/ }).click();
    await expect(page).toHaveURL(/\/admin\/gateways$/);
    await expect(page.getByTestId('gateways-page').getByRole('row').filter({ hasText: 'sim_gw' })).toBeVisible();
  });
});

test.describe('staff', () => {
  test.use({ storageState: storageStateFor('staff') });

  test('staff can read the gateway page but get no buttons', async ({ page }) => {
    await page.goto('/admin/gateways');
    const row = page.getByTestId('gateways-page').getByRole('row').filter({ hasText: 'sim_gw' });
    await expect(row).toBeVisible();
    await expect(page.getByTestId('gateways-page').getByRole('button', { name: /เพิ่มแบบตั้งค่าเอง|รหัสผ่าน|ตั้งชื่อ|เมนูเพิ่มเติม/ })).toHaveCount(0);
  });
});

test.describe('viewer', () => {
  test.use({ storageState: storageStateFor('viewer') });

  test('viewer has no access to the gateway page', async ({ page }) => {
    await page.goto('/admin/gateways');
    await expect(page.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeVisible();
  });
});
