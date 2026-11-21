import { test, expect } from '@playwright/test';
import { storageStateFor, seededIncidentId } from '../support.js';

// g7-telegram-wording: two Telegram groups, a destination per rule, the daily summary and the link address chosen on the page.
// The e2e server has no bot token, so nothing is ever sent; the tests restore every setting they change.
const API = '/api/notifier/settings';

test.describe('admin', () => {
  test.use({ storageState: storageStateFor('admin') });

  test('two groups: each has its own Chat ID and save; the admin group falls back to the main group when empty', async ({ page }) => {
    await page.goto('/admin/telegram');
    const main = page.getByLabel('กลุ่มหลัก (เจ้าหน้าที่)', { exact: true });
    const admin = page.getByLabel('กลุ่มผู้ดูแลระบบ', { exact: true });
    await expect(main).toBeVisible();
    await expect(page.getByText('ถ้ายังไม่ตั้ง ข้อความของกลุ่มนี้จะส่งไปที่กลุ่มหลักแทน')).toBeVisible();
    await admin.fill('-1009998887776');
    await page.getByRole('button', { name: 'บันทึก กลุ่มผู้ดูแลระบบ' }).click();
    await expect(page.getByText('บันทึก กลุ่มผู้ดูแลระบบ แล้ว')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('กลุ่มผู้ดูแลระบบ', { exact: true })).toHaveValue('-1009998887776');
    // the test buttons need the bot token (the e2e server has none) and say why
    await expect(page.getByRole('button', { name: 'ส่งข้อความทดสอบไปที่กลุ่มผู้ดูแลระบบ' })).toBeDisabled();
    // rules page: no longer says the admin group is missing
    await page.goto('/admin/rules');
    const gateway = page.getByTestId('rule-card').filter({ hasText: 'Gateway ขาดการเชื่อมต่อ' });
    await expect(gateway.getByLabel('ส่งแจ้งเตือนไปที่')).toHaveValue('admin');
    await expect(page.getByTestId('admin-group-missing')).toHaveCount(0);
    // restore
    await page.goto('/admin/telegram');
    await page.getByLabel('กลุ่มผู้ดูแลระบบ', { exact: true }).fill('');
    await page.getByRole('button', { name: 'บันทึก กลุ่มผู้ดูแลระบบ' }).click();
    await expect(page.getByText('ล้าง Chat ID ของกลุ่มผู้ดูแลระบบแล้ว')).toBeVisible();
    await page.goto('/admin/rules');
    await expect(page.getByTestId('admin-group-missing')).toContainText('จะส่งไปที่กลุ่มหลักแทน');
  });

  test('rules page: every rule has its destination; the defaults are main for temperature / AC and admin for gateway, sensor, battery', async ({ page }) => {
    await page.goto('/admin/rules');
    const expected = {
      'อุณหภูมินอกเกณฑ์': 'main',
      'Gateway ขาดการเชื่อมต่อ': 'admin',
      'เซนเซอร์ไม่ส่งข้อมูล': 'admin',
      'แบตเตอรี่เซนเซอร์ใกล้หมด': 'admin',
    };
    for (const [title, value] of Object.entries(expected)) {
      await expect(page.getByTestId('rule-card').filter({ hasText: title }).first().getByLabel('ส่งแจ้งเตือนไปที่')).toHaveValue(value);
    }
    await expect(page.getByLabel('ส่งแจ้งเตือนไปที่')).toHaveCount(7);
    // change one, save, reload, put it back
    const card = page.getByTestId('rule-card').filter({ hasText: 'แบตเตอรี่เซนเซอร์ใกล้หมด' });
    await card.getByLabel('ส่งแจ้งเตือนไปที่').selectOption('both');
    await card.getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByText('บันทึกกฎ “แบตเตอรี่เซนเซอร์ใกล้หมด” แล้ว')).toBeVisible();
    await page.reload();
    const again = page.getByTestId('rule-card').filter({ hasText: 'แบตเตอรี่เซนเซอร์ใกล้หมด' });
    await expect(again.getByLabel('ส่งแจ้งเตือนไปที่')).toHaveValue('both');
    await again.getByLabel('ส่งแจ้งเตือนไปที่').selectOption('admin');
    await again.getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByText('บันทึกกฎ “แบตเตอรี่เซนเซอร์ใกล้หมด” แล้ว')).toBeVisible();
  });

  test('link address: pick this server\'s address or type one; used at once, warning only for localhost, no .env text', async ({ page }) => {
    await page.goto('/admin/telegram');
    await expect(page.getByTestId('local-link-warning')).toBeVisible();
    const select = page.getByLabel('ที่อยู่เว็บสำหรับลิงก์ในข้อความ');
    const linkForm = select.locator('xpath=ancestor::form');
    // the options come from the server's own addresses (built with the web port of this page: 3999)
    await expect(select.locator('option')).not.toHaveCount(2); // default + custom + at least one real address
    const labels = await select.locator('option').allTextContents();
    expect(labels[0]).toBe('ค่าเริ่มต้นของโปรแกรม (http://localhost:3999)');
    expect(labels.at(-1)).toBe('กำหนดเอง…');
    expect(labels.slice(1, -1).every((l) => /:3999/.test(l))).toBe(true);
    // custom
    await select.selectOption({ label: 'กำหนดเอง…' });
    await page.getByLabel('ที่อยู่ที่กำหนดเอง').fill('http://192.168.137.1:3999/incidents');
    await linkForm.getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByLabel('ที่อยู่ที่กำหนดเอง')).toHaveAccessibleDescription(/ต้องขึ้นต้นด้วย http/);
    await page.getByLabel('ที่อยู่ที่กำหนดเอง').fill('http://192.168.137.1:3999');
    await linkForm.getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByTestId('base-url')).toHaveText('http://192.168.137.1:3999');
    await expect(page.getByTestId('local-link-warning')).toHaveCount(0);
    // persisted, and the API refuses a foreign origin even though the link address says otherwise (the origin check is untouched)
    await page.reload();
    await expect(page.getByTestId('base-url')).toHaveText('http://192.168.137.1:3999');
    const bad = await page.request.put(API, { data: { chatId: '' }, headers: { Origin: 'http://192.168.137.1:3999' } });
    expect(bad.status()).toBe(403);
    // back to the default
    await page.getByLabel('ที่อยู่เว็บสำหรับลิงก์ในข้อความ').selectOption({ index: 0 });
    await linkForm.getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByTestId('base-url')).toHaveText('http://localhost:3999');
    await expect(page.getByTestId('local-link-warning')).toBeVisible();
  });

  test('daily summary: OFF by default, saved with its time and destination, test button needs the bot token', async ({ page }) => {
    await page.goto('/admin/telegram');
    const toggle = page.getByRole('checkbox', { name: 'ส่งสรุปประจำวัน' });
    await expect(toggle).not.toBeChecked();
    await expect(page.getByLabel('เวลาที่ส่ง')).toHaveValue('23:05');
    await toggle.check();
    await page.getByLabel('เวลาที่ส่ง').selectOption('22:30');
    await page.getByLabel('ส่งไปที่', { exact: true }).selectOption('both');
    await expect(page.getByText('ยังไม่ได้ตั้งกลุ่มผู้ดูแลระบบ — สรุปจะส่งไปที่กลุ่มหลักแทน')).toBeVisible();
    await toggle.locator('xpath=ancestor::form').getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByText('บันทึกแล้ว — ส่งสรุปประจำวันเวลา 22:30 น.')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('checkbox', { name: 'ส่งสรุปประจำวัน' })).toBeChecked();
    await expect(page.getByLabel('เวลาที่ส่ง')).toHaveValue('22:30');
    await expect(page.getByRole('button', { name: 'ส่งสรุปของวันนี้ตอนนี้ (ทดสอบ)' })).toBeDisabled(); // no bot token on the e2e server
    // restore: off, 23:05, main
    await page.getByRole('checkbox', { name: 'ส่งสรุปประจำวัน' }).uncheck();
    await page.getByLabel('เวลาที่ส่ง').selectOption('23:05');
    await page.getByLabel('ส่งไปที่', { exact: true }).selectOption('main');
    await page.getByRole('checkbox', { name: 'ส่งสรุปประจำวัน' }).locator('xpath=ancestor::form').getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByText('บันทึกแล้ว — ปิดการส่งสรุปประจำวัน')).toBeVisible();
  });

  test('the audit log reads the Telegram settings in Thai', async ({ page }) => {
    await page.goto('/admin/audit');
    await expect(page.getByRole('cell', { name: 'ตั้งค่า Telegram' }).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: /กลุ่มผู้ดูแลระบบ: (ตั้งค่าแล้ว|ล้างแล้ว)/ }).first()).toBeVisible();
  });
});

test.describe('staff', () => {
  test.use({ storageState: storageStateFor('staff') });

  test('cannot read or change the Telegram settings, the test endpoints or the summary test (403)', async ({ page }) => {
    for (const [method, url] of [['get', API], ['put', API], ['post', '/api/notifier/test'], ['post', '/api/notifier/summary-test']]) {
      const r = await page.request[method](url, method === 'get' ? {} : { data: {} });
      expect(r.status(), `${method} ${url}`).toBe(403);
    }
  });

  test('sees each rule\'s destination read-only (disabled) and cannot save it', async ({ page }) => {
    await page.goto('/admin/rules');
    const select = page.getByLabel('ส่งแจ้งเตือนไปที่').first();
    await expect(select).toBeVisible();
    await expect(select).toBeDisabled();
    const r = await page.request.patch('/api/rules/low_battery', { data: { notify_to: 'none' } });
    expect(r.status()).toBe(403);
  });
});

test.describe('incident wording', () => {
  test.use({ storageState: storageStateFor('viewer') });

  test('the incident page uses the new heading and limits (one helper for the page and the Telegram text)', async ({ page }) => {
    await page.goto(`/incidents/${seededIncidentId()}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/อุณหภูมิ(เกิน|ต่ำกว่า)เกณฑ์/);
    await expect(page.getByText('อุณหภูมิที่ทำให้เกิดเหตุ')).toBeVisible();
    await expect(page.getByText(/เกณฑ์ \d+\.\d–\d+\.\d °C/)).toBeVisible();
    await expect(page.getByText('อุณหภูมินอกเกณฑ์')).toHaveCount(0);
  });
});
