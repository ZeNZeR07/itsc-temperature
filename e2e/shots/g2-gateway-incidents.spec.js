import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { openDb } from '../../backend/src/core/db.js';
import { createIncidentsService } from '../../backend/src/modules/incidents/service.js';
import { createEventBus } from '../../backend/src/core/eventBus.js';
import { systemClock } from '../../backend/src/core/clock.js';
import { storageStateFor } from '../support.js';

// g2-gateway-incidents UI check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js g2-gateway-incidents
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g2-gateway-incidents`;
const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const MIN = 60_000;
fs.mkdirSync(OUT, { recursive: true });

// a believable list: several kinds, open / แจ้งช่างแล้ว / closed, on real sensors and the gateway of the e2e harness
function plantList() {
  const db = openDb(DB);
  try {
    const svc = createIncidentsService({ db, bus: createEventBus(), clock: systemClock });
    const user = db.prepare("SELECT id FROM users WHERE username = 'e2e_staff'").get().id;
    const sensors = db.prepare("SELECT id FROM sensors WHERE room_id = 1 AND state = 'active' ORDER BY id").all().map((s) => s.id);
    const gw = db.prepare("SELECT id FROM gateways WHERE topic = 'sim_gw'").get().id;
    const open = (ruleKey, kind, id, value, agoMin, detail = {}) => {
      svc.onSignal({ ruleKey, targetKind: kind, targetId: id, signal: 'trigger', value, detail });
      const row = db.prepare('SELECT id FROM incidents WHERE type = ? AND target_kind = ? AND target_id = ? ORDER BY id DESC LIMIT 1').get(ruleKey, kind, id);
      db.prepare('UPDATE incidents SET opened_at = ? WHERE id = ?').run(Date.now() - agoMin * MIN, row.id);
      return row.id;
    };
    const ids = {};
    ids.offline = open('sensor_offline', 'sensor', sensors[0], 840, 14, { offlineSince: Date.now() - 14 * MIN });
    ids.battery = open('low_battery', 'sensor', sensors[1], 12, 95);
    ids.gateway = open('gateway_offline', 'gateway', gw, 300, 40, { topic: 'sim_gw', offlineSince: Date.now() - 40 * MIN });
    svc.requestTechnician(ids.battery, user, 'โทรแจ้งช่างแล้ว');
    // closed ones, newest first in the list
    for (let i = 0; i < 9; i += 1) {
      const kind = ['temp_out_of_range', 'low_battery', 'sensor_offline'][i % 3];
      const id = open(kind, 'sensor', sensors[(i + 1) % sensors.length], 28 + i, 300 + i * 90);
      if (i % 2) svc.onSignal({ ruleKey: kind, targetKind: 'sensor', targetId: sensors[(i + 1) % sensors.length], signal: 'clear', value: 22, detail: {} });
      else svc.resolve(id, user, 'เสร็จแล้ว');
    }
    return ids;
  } finally {
    db.close();
  }
}

// a gateway that really is offline (never seen): the dialog "ยังออฟไลน์" and the แจ้งช่าง flow are shot on it, one per run so a
// second run still finds an open incident to press the button on; the harness's live sensors and sim_gw are online, so the engine
// closes their incidents by itself
function plantDialog(tag) {
  const db = openDb(DB);
  try {
    const svc = createIncidentsService({ db, bus: createEventBus(), clock: systemClock });
    const lab = Number(db.prepare("INSERT INTO gateways(topic, name, online, last_seen) VALUES (?, ?, 0, ?)").run(`lab_${tag}`.replace(/-/g, '_'), `ห้องแล็บ ${tag}`, Date.now() - 50 * MIN).lastInsertRowid);
    svc.onSignal({ ruleKey: 'gateway_offline', targetKind: 'gateway', targetId: lab, signal: 'trigger', value: 3000, detail: { topic: `lab_${tag}`, offlineSince: Date.now() - 50 * MIN } });
    const id = db.prepare("SELECT id FROM incidents WHERE target_kind = 'gateway' AND target_id = ?").get(lab).id;
    db.prepare('UPDATE incidents SET opened_at = ? WHERE id = ?').run(Date.now() - 50 * MIN, id);
    db.prepare("INSERT OR REPLACE INTO rule_state(rule_key, target_kind, target_id, state) VALUES ('gateway_offline','gateway',?,?)").run(lab, JSON.stringify({ active: true, since: Date.now() - 50 * MIN }));
    return id;
  } finally {
    db.close();
  }
}

const shotPath = (name) => path.join(OUT, `${name}.png`);

for (const [who, sizes] of [['admin', ['desktop', 'phone']], ['staff', ['desktop', 'phone']], ['viewer', ['desktop']]]) {
  test.describe(who, () => {
    test.use({ storageState: storageStateFor(who) });
    for (const size of sizes) {
      test(`${who} ${size}`, async ({ page }) => {
        test.setTimeout(100_000);
        await page.setViewportSize(SIZES[size]);
        const tag = `${who}-${size}`;
        const shot = async (name, full = true) => page.screenshot({ path: shotPath(`${tag}-${name}`), fullPage: full });
        let ids;
        if (who === 'admin' && size === 'desktop') ids = plantList(); // once: later runs find the rows already there
        ids ??= (() => {
          const db = openDb(DB);
          try {
            const get = (type) => db.prepare('SELECT id FROM incidents WHERE type = ? ORDER BY id DESC LIMIT 1').get(type)?.id;
            return { offline: get('sensor_offline'), battery: get('low_battery'), gateway: get('gateway_offline') };
          } finally { db.close(); }
        })();

        // ---- part 2: the incidents list ----
        await page.goto('/incidents');
        await expect(page.getByLabel('สถานะ')).toHaveValue('active');
        await shot('01-list-default');
        if (who !== 'viewer') {
          await page.getByRole('button', { name: /ปิดแล้ว \(/ }).click();
          await shot('02-list-closed-open');
          await page.getByRole('button', { name: /ปิดแล้ว \(/ }).click();
        }
        await page.getByLabel('สถานะ').selectOption('all');
        await shot('03-list-all');
        await page.goto('/incidents?type=ac_slow_cooldown');
        await expect(page.getByText('ไม่มีเหตุการณ์ที่ยังไม่ปิด')).toBeVisible();
        await shot('04-list-empty');

        // ---- part 2: the detail page ----
        // an offline sensor (still offline -> the question) and a low battery (to be requested)
        await page.goto(`/incidents/${ids.battery}`);
        await expect(page.getByTestId('state')).toBeVisible();
        await shot('05-detail-battery-requested');
        ids.dialog = plantDialog(tag);
        await page.goto(`/incidents/${ids.dialog}`);
        await expect(page.getByTestId('state')).toBeVisible();
        await shot('06-detail-gateway-open');
        if (who === 'viewer') {
          // a แจ้งช่าง made by staff without Telegram: a viewer still sees that somebody must phone (saved on the timeline event)
          const req = (() => { const db = openDb(DB); try { return db.prepare("SELECT incident_id FROM incident_events WHERE action = 'technician_requested' AND channel = 'none' ORDER BY id DESC LIMIT 1").get()?.incident_id; } finally { db.close(); } })();
          if (req) { await page.goto(`/incidents/${req}`); await expect(page.getByTestId('notify-result')).toBeVisible(); await shot('07-detail-requested-by-staff'); }
          return;
        }
        if (who === 'staff') {
          await page.getByRole('button', { name: 'แจ้งช่าง' }).click();
          await expect(page.getByTestId('notify-result')).toBeVisible();
          await shot('07-detail-after-notify');
        }
        await page.getByRole('button', { name: 'ซ่อมแล้ว' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await shot('08-detail-confirm-dialog', false);
        await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิก' }).click();

        // ---- every other place that shows incidents / links to the list ----
        await page.goto('/');
        await page.waitForTimeout(1500);
        await shot('09-dashboard');
      });
    }
  });
}

// ---- part 1: the gateway install page ----
for (const size of ['desktop', 'phone']) {
  test.describe(`admin install ${size}`, () => {
    test.use({ storageState: storageStateFor('admin') });
    test(`install page ${size}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(SIZES[size]);
      const shot = async (name, full = true) => page.screenshot({ path: shotPath(`admin-${size}-install-${name}`), fullPage: full });
      // the e2e server's own addresses depend on the machine: fix what the page is offered so the picture is stable
      await page.route('**/api/gateways/install/addresses', (route) => route.fulfill({
        json: { addresses: [{ address: '192.168.137.1', interface: 'Mobile Hotspot', virtual: false }, { address: '10.42.0.217', interface: 'Ethernet', virtual: false }, { address: '100.78.0.44', interface: 'Tailscale', virtual: true }] },
      }));
      await page.route('**/api/gateways/install/info', async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        await route.fulfill({ response: res, json: { ...body, defaults: { ...body.defaults, mqttHost: '' } } });
      });
      await page.goto('/admin/gateways/install');
      await page.getByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }).click();
      await expect(page.getByTestId('broker-suggestions')).toBeVisible();
      await shot('01-empty-with-suggestions');
      await page.getByRole('button', { name: /Mobile Hotspot/ }).click();
      await shot('02-suggestion-picked');
      const host = page.getByLabel('MQTT broker (IP หรือชื่อ server)');
      await host.fill('localhost');
      await page.getByLabel('Topic ของ gateway').fill('shot_gw');
      await page.getByLabel('Wi-Fi (SSID สำหรับอุปกรณ์ IoT)').fill('ITSC-IoT');
      await page.getByLabel('รหัสผ่าน Wi-Fi', { exact: true }).fill('shot-pass-1234');
      await page.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }).click();
      await expect(page.getByText('บอร์ดต่อ localhost ไม่ได้')).toBeVisible();
      await shot('03-localhost-refused');
      // pages that show the same broker setting
      await page.goto('/admin/gateways');
      await shot('04-gateways-list');
      await page.goto('/admin/system');
      await page.waitForTimeout(1000);
      await shot('05-system');
    });
  });
}
