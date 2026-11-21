import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { storageStateFor, BASE_URL, seededIncidentId } from '../support.js';

// g7-telegram-wording screenshot audit — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g7-telegram-wording
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g7-telegram-wording`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const NOW = Date.now();
const MIN = 60000;
const room = { id: 1, name: 'ITSC Corner Co-Working' };
const sensorTarget = { name: 'LYWSD034167e1(ฝั่งประตูเล็ก)', roomId: 1, roomName: room.name, roomArchived: false };
const inc = (over) => ({
  id: 9001, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 1, state: 'auto_resolved', opened_at: NOW - 70 * MIN, closed_at: NOW - 47 * MIN,
  trigger_value: 26.14, notify_count: 1, last_notified_at: NOW - 70 * MIN, detail: { direction: 'high', clearValue: 25.96 }, target: sensorTarget, events: [], ...over,
});
const FAKE = [
  inc({ id: 9001, peak: { max: 26.43, min: 25.9 } }),
  inc({ id: 9002, state: 'open', closed_at: null, trigger_value: 17.24, detail: { direction: 'low' }, opened_at: NOW - 12 * MIN }),
  inc({ id: 9003, type: 'sensor_offline', state: 'open', closed_at: null, trigger_value: 240, detail: { offlineSince: NOW - 16 * MIN }, opened_at: NOW - 12 * MIN }),
  inc({ id: 9004, type: 'gateway_offline', target_kind: 'gateway', state: 'technician_requested', closed_at: null, trigger_value: 120, detail: { offlineSince: NOW - 9 * MIN }, opened_at: NOW - 7 * MIN,
    target: { name: 'ITSC_Co-Working', topic: 'Co-Working', impact: { sensors: 3, rooms: [room.name] } } }),
  inc({ id: 9006, type: 'gateway_offline', target_kind: 'gateway', state: 'open', closed_at: null, trigger_value: 120, detail: { offlineSince: NOW - 9 * MIN }, opened_at: NOW - 7 * MIN,
    target: { name: 'ITSC_Co-Working', topic: 'Co-Working', impact: { sensors: 3, rooms: [room.name] } } }),
  inc({ id: 9007, type: 'gateway_offline', target_kind: 'gateway', state: 'auto_resolved', trigger_value: 120, detail: { offlineSince: NOW - 40 * MIN, onlineAt: NOW - 36 * MIN }, opened_at: NOW - 38 * MIN, closed_at: NOW - 36 * MIN,
    target: { name: 'ITSC_Co-Working', topic: 'Co-Working', impact: { sensors: 3, rooms: [room.name] } } }),
  inc({ id: 9005, type: 'low_battery', state: 'open', closed_at: null, trigger_value: 17.6, detail: {}, opened_at: NOW - 5 * MIN }),
];

test('g7 telegram wording screenshots', async ({ browser }) => {
  test.setTimeout(600_000);
  fs.mkdirSync(OUT, { recursive: true });
  const problems = [];
  for (const role of ['admin', 'staff']) {
    for (const [sizeName, viewport] of Object.entries(SIZES)) {
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
      const page = await ctx.newPage();
      const tag = `${role}-${sizeName}`;
      const snap = async (name, full = true) => {
        console.log('snap', name, tag);
        await page.waitForTimeout(400);
        const over = await page.evaluate(() => { const el = globalThis.document.documentElement; return el.scrollWidth - el.clientWidth; });
        if (over > 0) problems.push(`${name}-${tag}: horizontal scroll ${over}px`);
        await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`), fullPage: full });
      };
      const go = async (url) => { console.log('go', url); await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };
      const api = (method, url, data) => ctx.request[method](url, data ? { data } : {});

      if (role === 'admin') {
        // ---- Telegram page ----
        await go('/admin/telegram');
        await snap('telegram-1-empty');
        await api('put', '/api/notifier/settings', { chatId: '-1001234567890', adminChatId: '-1009876543210' });
        await go('/admin/telegram');
        await snap('telegram-2-both-groups');
        // the native list cannot be photographed open: show the same options as a visible list
        const select = page.getByLabel('ที่อยู่เว็บสำหรับลิงก์ในข้อความ');
        await select.evaluate((el) => { el.size = el.options.length; });
        await snap('telegram-3-address-select-open');
        await select.evaluate((el) => { el.size = 0; });
        await select.selectOption({ label: 'กำหนดเอง…' });
        await page.getByLabel('ที่อยู่ที่กำหนดเอง').fill('http://itsc-server.local:5173');
        await snap('telegram-4-custom-address');
        await page.getByLabel('ที่อยู่ที่กำหนดเอง').fill('http://itsc-server.local/path');
        await select.locator('xpath=ancestor::form').getByRole('button', { name: 'บันทึก' }).click();
        await snap('telegram-5-custom-address-error');
        await page.getByLabel('ที่อยู่ที่กำหนดเอง').fill('http://192.168.137.1:3999');
        await select.locator('xpath=ancestor::form').getByRole('button', { name: 'บันทึก' }).click();
        await snap('telegram-6-address-saved-no-warning');
        await page.getByRole('checkbox', { name: 'ส่งสรุปประจำวัน' }).check();
        await page.getByLabel('เวลาที่ส่ง').selectOption('22:30');
        await page.getByLabel('ส่งไปที่', { exact: true }).selectOption('both');
        await snap('telegram-7-summary-settings');
        await page.getByRole('checkbox', { name: 'ส่งสรุปประจำวัน' }).locator('xpath=ancestor::form').getByRole('button', { name: 'บันทึก' }).click();
        await snap('telegram-8-summary-saved');
        // restore
        await api('put', '/api/notifier/settings', { chatId: '', adminChatId: '', linkBaseUrl: '', summaryEnabled: false, summaryTime: '23:05', summaryTo: 'main' });

        // ---- rules page: destination selects ----
        await go('/admin/rules');
        await snap('rules-1-top');
        const card = page.getByTestId('rule-card').filter({ hasText: 'Gateway ขาดการเชื่อมต่อ' });
        await card.scrollIntoViewIfNeeded();
        await card.getByLabel('ส่งแจ้งเตือนไปที่').selectOption('both');
        await card.screenshot({ path: path.join(OUT, `rules-2-gateway-card-both-${tag}.png`) });
        await page.getByTestId('rule-card').filter({ hasText: 'อุณหภูมินอกเกณฑ์' }).getByLabel('ส่งแจ้งเตือนไปที่').selectOption('none');
        await snap('rules-3-dirty-and-none');
        const lastCard = page.getByTestId('rule-card').last();
        await lastCard.getByLabel('ส่งแจ้งเตือนไปที่').selectOption('none');
        await lastCard.scrollIntoViewIfNeeded();
        await lastCard.screenshot({ path: path.join(OUT, `rules-4-last-card-none-${tag}.png`) });
        await go('/admin/rules');
      } else {
        await go('/admin/telegram');
        await snap('telegram-staff-no-access');
        await go('/admin/rules');
        await snap('rules-staff-readonly');
      }

      // ---- incidents: list + details with the new wording (extra rows are injected into the API answers) ----
      await page.route('**/api/incidents?*', async (route) => {
        const r = await route.fetch();
        const body = await r.json();
        await route.fulfill({ response: r, json: { ...body, incidents: [...FAKE, ...(body.incidents ?? [])] } });
      });
      await page.route(/\/api\/incidents\/(900\d)$/, async (route) => {
        const id = Number(route.request().url().split('/').pop());
        const found = FAKE.find((i) => i.id === id);
        await route.fulfill({ json: { incident: { ...found, stillAbnormal: found.state === 'open', events: [{ id: 1, at: found.opened_at, actor_user_id: null, actor_name: null, action: 'opened', note: null, channel: null }] } } });
      });
      await go('/incidents?state=all');
      await snap('incidents-list');
      for (const [id, name] of [[9001, 'detail-temp-high-recovered'], [9002, 'detail-temp-low-open'], [9003, 'detail-sensor-offline'], [9004, 'detail-gateway-technician'], [9005, 'detail-battery'], [9006, 'detail-gateway-open-impact'], [9007, 'detail-gateway-recovered']]) {
        await go(`/incidents/${id}`);
        await snap(name);
      }
      await page.unroute('**/api/incidents?*');
      await go(`/incidents/${seededIncidentId()}`);
      await snap('detail-seeded-real');

      // ---- other pages that show the same features ----
      await go('/');
      await snap('dashboard');
      await go('/floorplan');
      await snap('floorplan', false);
      if (role === 'admin') {
        await go('/admin/audit');
        await snap('audit-telegram-rows');
        await go('/admin/system');
        await snap('system-status');
      }
      await ctx.close();
    }
  }
  fs.writeFileSync(path.join(OUT, 'problems.txt'), problems.length ? problems.join('\n') : 'no horizontal scroll on any shot\n');
});
