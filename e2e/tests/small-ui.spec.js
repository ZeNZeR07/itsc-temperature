import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

test.use({ storageState: storageStateFor('admin') });

test('history: CSV export downloads a file with Thai headers', async ({ page }) => {
  await page.goto('/history');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'ส่งออก CSV' }).click()]);
  // readable Thai name with the centre and the Bangkok dates (พ.ศ.), never raw milliseconds
  expect(download.suggestedFilename()).toMatch(/^ประวัติ-.+-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
  const text = fs.readFileSync(await download.path(), 'utf8');
  expect(text.split('\r\n')[0]).toBe('﻿วันที่,เวลา,ศูนย์,เซนเซอร์,เฉลี่ย (°C),ต่ำสุด (°C),สูงสุด (°C)');
});

test('centre page: one save button per card and the closed days say how to set a time', async ({ page }) => {
  await page.goto('/admin/rooms/1');
  await expect(page.locator('#centre-info').getByRole('button', { name: /^บันทึก/ })).toHaveCount(1);
  await expect(page.locator('#centre-hours').getByRole('button', { name: /^บันทึก/ })).toHaveCount(1);
  await expect(page.locator('#centre-hours')).toContainText('ติ๊ก ‘เปิด’ เพื่อกำหนดเวลา');
});

test('rules: one quiet save button per card until a rule is edited; the extra timers sit under ขั้นสูง', async ({ page }) => {
  await page.goto('/admin/rules');
  const card = page.getByTestId('rule-card').first();
  await expect(card.getByRole('button', { name: 'บันทึก' })).toHaveCount(1);
  await expect(card.getByRole('button', { name: 'บันทึก' })).not.toHaveClass(/bg-sky-600/);
  await card.getByRole('spinbutton').first().fill('7');
  await expect(card.getByRole('button', { name: 'บันทึก' })).toHaveClass(/bg-sky-600/);
  await expect(page.getByTestId('rule-advanced').first()).not.toHaveAttribute('open', '');
});

test('phone: the จัดการ list is folded behind one heading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'เมนู', exact: true }).click();
  const toggle = page.getByRole('button', { name: 'จัดการ', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('link', { name: 'บันทึกการใช้งาน' })).toBeHidden();
  await toggle.click();
  await expect(page.getByRole('link', { name: 'บันทึกการใช้งาน' })).toBeVisible();
});

test('users: ปิดบัญชี is a plain button; floor plan file picker is the Thai เลือกไฟล์… button', async ({ page }) => {
  await page.goto('/admin/users');
  const row = page.getByRole('row').filter({ hasText: 'e2e_viewer' });
  await expect(row.getByRole('button')).toHaveText(['รีเซ็ตรหัส', 'ปิดบัญชี']);
  await page.goto('/floorplan?roomId=1');
  await page.getByText(/ตั้งค่ารูปผัง/).first().click();
  await expect(page.getByRole('button', { name: 'เลือกไฟล์…' })).toBeVisible();
});
