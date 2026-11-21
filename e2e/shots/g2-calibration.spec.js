import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL } from '../support.js';

// g2-calibration UI check — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g2-calibration
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g2-calibration`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const REF = 'อุณหภูมิจากเครื่องวัดอ้างอิง (°C)';

for (const [sizeName, viewport] of Object.entries(SIZES)) {
  test(`g2 shots ${sizeName}`, async ({ browser }) => {
    fs.mkdirSync(OUT, { recursive: true });
    const hscroll = [];
    const mk = async (role) => {
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
      return { ctx, page: await ctx.newPage() };
    };
    const admin = await mk('admin');
    const staff = await mk('staff');
    const snapOf = (page, role) => async (name) => {
      await page.waitForTimeout(400);
      const over = await page.evaluate(() => { const el = globalThis.document.documentElement; return el.scrollWidth - el.clientWidth; });
      if (over > 0) hscroll.push(`${role}:${name}:${over}`);
      await page.screenshot({ path: path.join(OUT, `${name}-${role}-${sizeName}.png`), fullPage: true });
    };
    // an open ⋯ menu closes on resize: a fullPage shot would close it, so menus are shot at the viewport (button scrolled into view)
    const snapMenu = async (page, role, name) => {
      await expect(page.getByRole('menu')).toBeVisible();
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(OUT, `${name}-${role}-${sizeName}.png`) });
    };
    const a = admin.page;
    const snapA = snapOf(a, 'admin');
    const snapS = snapOf(staff.page, 'staff');
    const sensors = (await (await a.request.get('/api/sensors')).json()).sensors;
    const sensor = sensors.find((s) => s.name === 'เซนเซอร์ 3');
    const url = `/admin/sensors/${sensor.id}?tab=calibration`;

    // long history: several closed sessions first
    for (let i = 0; i < 6; i += 1) {
      const s = (await (await a.request.post('/api/calibration/sessions', { data: { sensorId: sensor.id } })).json()).session;
      await a.request.post(`/api/calibration/sessions/${s.id}/discard`, { data: {} });
    }

    await a.goto(url);
    await expect(a.getByRole('button', { name: 'เริ่มสอบเทียบ' })).toBeVisible();
    await snapA('1-calibration-empty');
    await a.getByRole('button', { name: 'เริ่มสอบเทียบ' }).click();
    await expect(a.getByText('0/5')).toBeVisible();
    await expect(a.getByTestId('sensor-now')).toContainText(/\d+\.\d\d °C/);
    await snapA('2-session-started');
    const raw = Number((await a.getByTestId('sensor-now').innerText()).match(/(-?\d+\.\d\d) °C/)[1]);
    await a.getByLabel(REF).fill('-0.3');
    await expect(a.getByText(/ค่าห่างจากเซนเซอร์เกิน 5 °C/)).toBeVisible();
    await snapA('3-warning-difference-typed');
    for (let i = 1; i <= 5; i += 1) {
      await a.getByLabel(REF).fill((raw - 0.4).toFixed(1));
      await a.getByRole('button', { name: 'บันทึกจุด' }).click();
      await expect(a.getByText(`${i}/5`, { exact: true })).toBeVisible();
      if (i === 2) await snapA('4-two-points-preview');
    }
    await snapA('5-five-points-preview');
    await a.getByRole('button', { name: 'นำไปใช้' }).click();
    await expect(a.getByText('นำค่า offset ไปใช้แล้ว')).toBeVisible();
    await snapA('6-after-apply-reset-button');
    // history: the cancelled rounds are folded behind a link
    await a.getByRole('button', { name: /^แสดงรอบที่ยกเลิก/ }).click();
    await snapA('6b-history-with-cancelled-rounds');

    // switched off while still carrying an offset: reset + history stay, start is gone
    await a.request.patch(`/api/sensors/${sensor.id}`, { data: { state: 'disabled' } });
    await a.goto(url);
    await expect(a.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' })).toBeVisible();
    await expect(a.getByRole('button', { name: 'เริ่มสอบเทียบ' })).toHaveCount(0);
    await snapA('6c-disabled-with-offset');
    await a.request.patch(`/api/sensors/${sensor.id}`, { data: { state: 'active' } });

    // everywhere else the calibration shows
    await a.goto(`/admin/sensors/${sensor.id}`);
    await expect(a.getByText('offset', { exact: true })).toBeVisible();
    await snapA('7-sensor-info-with-offset');
    await a.goto('/admin/sensors');
    await expect(a.getByTestId('calibration-cell').filter({ hasText: 'offset' }).first()).toBeVisible(); // desktop column and phone card line
    await snapA('8-sensors-list-offset-column');
    const rows = a.getByRole('row');
    await rows.last().getByRole('button', { name: /^เมนูเพิ่มเติม/ }).click();
    await snapMenu(a, 'admin', '9-sensors-list-last-row-menu');
    await a.keyboard.press('Escape');
    await rows.nth(1).getByRole('button', { name: /^เมนูเพิ่มเติม/ }).click();
    await snapMenu(a, 'admin', '9b-sensors-list-first-row-menu');
    await a.keyboard.press('Escape');
    await a.goto('/admin/rooms/1');
    await expect(a.getByRole('heading', { name: 'เซนเซอร์ของศูนย์', level: 2 })).toBeVisible();
    await snapA('10-centre-sensors-with-offset');
    const centreRows = a.locator('table.sensor-cards').first().getByRole('row');
    if (await centreRows.count() > 1) {
      await centreRows.last().getByRole('button', { name: /^เมนูเพิ่มเติม/ }).click();
      await snapMenu(a, 'admin', '10b-centre-sensors-last-row-menu');
      await a.keyboard.press('Escape');
    }
    await staff.page.goto('/admin/rooms/1');
    await expect(staff.page.getByRole('heading', { name: 'เซนเซอร์ของศูนย์', level: 2 })).toBeVisible();
    await snapS('10c-centre-sensors-with-offset');

    // staff: read-only views of the same sensor while it carries an offset
    await staff.page.goto(url);
    await expect(staff.page.getByRole('heading', { name: 'ประวัติการสอบเทียบ' })).toBeVisible();
    await expect(staff.page.getByTestId('offset-now')).toContainText('offset ปัจจุบัน');
    await snapS('11-calibration-tab-readonly');
    await staff.page.goto(`/admin/sensors/${sensor.id}`);
    await expect(staff.page.getByText('offset', { exact: true })).toBeVisible();
    await snapS('12-sensor-info-readonly');
    await staff.page.goto('/admin/sensors');
    await expect(staff.page.getByRole('row').nth(1)).toBeVisible();
    await snapS('13-sensors-list');

    // the reset dialog and the result
    await a.goto(url);
    await a.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' }).click();
    await expect(a.getByRole('dialog')).toBeVisible();
    await snapA('14-reset-dialog');
    await expect(a.getByRole('dialog').getByRole('button', { name: 'ยกเลิก', exact: true })).toBeVisible();
    await a.getByRole('dialog').getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ', exact: true }).click();
    await expect(a.getByText('คืนค่าเป็นข้อมูลดิบแล้ว (offset 0)', { exact: false })).toBeVisible();
    await snapA('15-after-reset');
    await expect(a.getByText('ถูกคืนค่าแล้ว')).toBeVisible();
    await a.goto('/admin/audit');
    await expect(a.getByRole('table')).toContainText('คืนค่าเซนเซอร์เป็นข้อมูลดิบ');
    await snapA('16-audit-reset-label');

    await admin.ctx.close();
    await staff.ctx.close();
    expect(hscroll, `page-wide horizontal scroll: ${hscroll.join(', ')}`).toEqual([]);
  });
}
