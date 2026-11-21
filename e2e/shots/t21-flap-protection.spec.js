import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { test } from '@playwright/test';
import { storageStateFor } from '../support.js';
import { formatIncidentMessage, formatFlapSummary } from '../../backend/src/modules/notifier/format.js';

// t21-flap-protection screenshot check (not part of the normal e2e run): run with
//   npx playwright test -c e2e/screenshots.config.js t21-flap-protection
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\t21-flap-protection`;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DB = path.join(HERE, '..', '.tmp', 'itsc.sqlite');
const SIZES = [[1280, 800], [390, 844]];
const MIN = 60000;

const settle = async (page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(600); };

// Incidents written straight into the e2e database (the real engine ignores gateways that never connected: last_seen NULL).
function seed() {
  const db = new Database(DB);
  db.pragma('busy_timeout = 5000');
  const now = Date.now();
  const gw = (topic, name) => Number(db.prepare('INSERT INTO gateways(topic, name, online, last_seen) VALUES (?, ?, 0, NULL)').run(topic, name).lastInsertRowid);
  const inc = (type, kind, id, state, openedAt, closedAt, value, detail, events) => {
    const iid = Number(db.prepare('INSERT INTO incidents(type, target_kind, target_id, state, opened_at, closed_at, trigger_value, notify_count, last_notified_at, detail) VALUES (?,?,?,?,?,?,?,1,?,?)')
      .run(type, kind, id, state, openedAt, closedAt, value, openedAt, detail === null ? null : JSON.stringify(detail)).lastInsertRowid);
    for (const [at, action] of events) db.prepare('INSERT INTO incident_events(incident_id, at, actor_user_id, action) VALUES (?, ?, NULL, ?)').run(iid, at, action);
    return iid;
  };
  const lab = gw('lab', 'ห้องแล็บ');
  const ids = {};
  ids.flapping = inc('gateway_offline', 'gateway', lab, 'open', now - 25 * MIN, null, 130, { topic: 'lab', offlineSince: now - 5 * MIN, flaps: 3, lastReopenedAt: now - 5 * MIN }, [
    [now - 25 * MIN, 'opened'], [now - 20 * MIN, 'auto_resolved'], [now - 17 * MIN, 'reopened'], [now - 12 * MIN, 'auto_resolved'], [now - 5 * MIN, 'reopened'],
  ]);
  const lab2 = gw('lab2', 'lab2');
  ids.closed = inc('gateway_offline', 'gateway', lab2, 'auto_resolved', now - 40 * MIN, now - 35 * MIN, 120, { topic: 'lab2', offlineSince: now - 42 * MIN }, [[now - 40 * MIN, 'opened'], [now - 35 * MIN, 'auto_resolved']]);
  const lab3 = gw('lab3', 'lab3');
  ids.old = inc('gateway_offline', 'gateway', lab3, 'open', now - 3 * 3600_000, null, 0, { topic: 'lab3' }, [[now - 3 * 3600_000, 'opened']]); // opened before t21: no offlineSince
  ids.sensor = inc('sensor_offline', 'sensor', 1, 'open', now - 6 * MIN, null, 200, { roomId: 1, offlineSince: now - 9 * MIN }, [[now - 6 * MIN, 'opened']]);
  // a gateway the technician was called for: it came back 4 min ago, the page must not keep counting
  const lab4 = gw('lab4', 'lab4');
  ids.techBack = inc('gateway_offline', 'gateway', lab4, 'technician_requested', now - 50 * MIN, null, 120, { topic: 'lab4', offlineSince: now - 52 * MIN, onlineAt: now - 4 * MIN }, [[now - 50 * MIN, 'opened'], [now - 45 * MIN, 'technician_requested']]);
  for (let i = 0; i < 12; i += 1) {
    const g = gw(`lab_extra_${i}`, `Gateway ทดสอบ ${i + 1}`);
    inc('gateway_offline', 'gateway', g, 'auto_resolved', now - (60 + i * 7) * MIN, now - (55 + i * 7) * MIN, 125, { topic: `lab_extra_${i}`, offlineSince: now - (62 + i * 7) * MIN, flaps: i % 4 }, [[now - (60 + i * 7) * MIN, 'opened'], [now - (55 + i * 7) * MIN, 'auto_resolved']]);
  }
  ids.temp = Number(db.prepare("SELECT id FROM incidents WHERE type = 'temp_out_of_range' ORDER BY id LIMIT 1").get().id);
  db.close();
  return { ids, now };
}

test('t21 Telegram message previews (text files)', () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.rmSync(path.join(OUT, 'ids.json'), { force: true }); // the e2e database is new on every run: seed again
  const now = Date.now();
  const o = { baseUrl: 'https://itsc.example', timezone: 'Asia/Bangkok', now };
  const gw = { id: 5, type: 'gateway_offline', target_kind: 'gateway', target_id: 2, trigger_value: 120, opened_at: now - 3 * MIN, closed_at: null, detail: { topic: 'lab', offlineSince: now - 5 * MIN, flaps: 1 } };
  const t = { name: 'ห้องแล็บ', topic: 'lab', roomName: null };
  const sensor = { ...gw, id: 6, type: 'sensor_offline', target_kind: 'sensor' };
  const parts = [
    formatIncidentMessage(gw, t, 'opened', o),
    formatIncidentMessage({ ...gw, closed_at: now }, t, 'recovered', o),
    formatIncidentMessage(gw, t, 'reopened', o),
    formatIncidentMessage(gw, t, 'reminder', o),
    formatIncidentMessage(sensor, { name: 'เซนเซอร์ 1', roomName: 'ITSC Corner Co-Working' }, 'opened', o),
    formatFlapSummary(gw, t, { count: 12, windowMin: 10, online: true }, o),
  ];
  fs.writeFileSync(path.join(OUT, 'telegram-messages.txt'), parts.join('\n\n----------\n\n'), 'utf8');
});

for (const role of ['admin', 'staff']) {
  for (const [w, h] of SIZES) {
    test(`t21 shots ${role} ${w}`, async ({ browser }) => {
      test.setTimeout(280_000);
      fs.mkdirSync(OUT, { recursive: true });
      const shot = (page, name, full = true) => page.screenshot({ path: path.join(OUT, `${role}-${name}-${w}.png`), fullPage: full });
      // seed once (the first test of the run); later tests reuse the rows
      const ids = JSON.parse(fs.existsSync(path.join(OUT, 'ids.json')) ? fs.readFileSync(path.join(OUT, 'ids.json'), 'utf8') : 'null') ?? (() => {
        const s = seed();
        fs.writeFileSync(path.join(OUT, 'ids.json'), JSON.stringify(s.ids));
        return s.ids;
      })();
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport: { width: w, height: h }, locale: 'th-TH' });
      const page = await ctx.newPage();

      const pages = [
        ['dashboard', '/'],
        ['incidents', '/incidents'],
        ['incidents-active', '/incidents?state=active'],
        ['incidents-gateway', '/incidents?type=gateway_offline'],
        ['incidents-sensor', '/incidents?type=sensor_offline'],
        ['incident-gw-flapping', `/incidents/${ids.flapping}`],
        ['incident-gw-closed', `/incidents/${ids.closed}`],
        ['incident-gw-old', `/incidents/${ids.old}`],
        ['incident-sensor-offline', `/incidents/${ids.sensor}`],
        ['incident-gw-tech-back', `/incidents/${ids.techBack}`],
        ['incident-temp', `/incidents/${ids.temp}`],
        ['rules', '/admin/rules'],
        ['gateways', '/admin/gateways'],
      ];
      for (const [name, url] of pages) {
        await page.goto(url); await settle(page); await shot(page, name);
      }

      // interactive states
      await page.goto('/incidents'); await settle(page);
      await page.locator('select').first().focus();
      await shot(page, 'incidents-filter-focus', false);

      await page.goto('/admin/rules'); await settle(page);
      const card = page.getByTestId('rule-card').filter({ hasText: 'Gateway ขาดการเชื่อมต่อ' });
      await card.scrollIntoViewIfNeeded();
      await shot(page, 'rules-gateway-card', false);
      if (role === 'admin') {
        const grace = card.getByLabel('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)');
        await grace.fill('-5');
        await card.getByRole('button', { name: 'บันทึก' }).click();
        await page.waitForTimeout(300);
        await shot(page, 'rules-gateway-error', false);
        await grace.fill('0');
        await card.getByLabel('จำกัด Telegram ต่อเป้าหมาย (นาที)').fill('2000');
        await card.getByRole('button', { name: 'บันทึก' }).click();
        await page.waitForTimeout(300);
        await shot(page, 'rules-gateway-error-max', false);
        await grace.fill('120');
        await card.getByLabel('จำกัด Telegram ต่อเป้าหมาย (นาที)').fill('10');
        await card.getByRole('button', { name: 'บันทึก' }).click();
        await page.waitForTimeout(500);
        await shot(page, 'rules-gateway-saved-toast', false);
        const sensorCard = page.getByTestId('rule-card').filter({ hasText: 'เซนเซอร์ไม่ส่งข้อมูล' });
        await sensorCard.scrollIntoViewIfNeeded();
        await shot(page, 'rules-sensor-card', false);
      }

      // incident page with action buttons / note form
      await page.goto(`/incidents/${ids.flapping}`); await settle(page);
      await shot(page, 'incident-gw-flapping-top', false);
      await ctx.close();
    });
  }
}
