import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../../backend/src/core/db.js';
import { createIncidentsService } from '../../backend/src/modules/incidents/service.js';
import { createEventBus } from '../../backend/src/core/eventBus.js';
import { systemClock } from '../../backend/src/core/clock.js';
import { storageStateFor } from '../support.js';

// g2-gateway-incidents part 2: the incidents page flow (P10 list, P8 how แจ้งช่าง was sent, P9 ask before closing something still abnormal).
// The incidents are written straight into the e2e database (like the seed in global-setup.js) with a fake AC target: no live rule of
// the e2e server touches it, so the "still abnormal" state we plant stays put.
const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.tmp/itsc.sqlite');
const MIN = 60_000;

function plant(specs) {
  const db = openDb(DB);
  try {
    const svc = createIncidentsService({ db, bus: createEventBus(), clock: systemClock });
    const user = db.prepare("SELECT id FROM users WHERE username = 'e2e_staff'").get().id;
    const ids = [];
    for (const s of specs) {
      svc.onSignal({ ruleKey: 'ac_baseline_dev', targetKind: 'ac', targetId: s.ac, signal: 'trigger', value: 24.2, detail: {} });
      const id = db.prepare("SELECT id FROM incidents WHERE type = 'ac_baseline_dev' AND target_id = ? ORDER BY id DESC LIMIT 1").get(s.ac).id;
      db.prepare('UPDATE incidents SET opened_at = ? WHERE id = ?').run(Date.now() - (s.agoMin ?? 5) * MIN, id);
      if (s.close) svc.resolve(id, user, 'ปิดแล้วใน seed');
      if (s.abnormal) {
        db.prepare("INSERT OR REPLACE INTO rule_state(rule_key, target_kind, target_id, state) VALUES ('ac_baseline_dev','ac',?,?)").run(s.ac, JSON.stringify({ active: true }));
      }
      ids.push(id);
    }
    return ids;
  } finally {
    db.close();
  }
}

test.use({ storageState: storageStateFor('staff') });

test('P10 desktop: the list starts on "ยังไม่ปิด"; closed ones hide under "ปิดแล้ว (N)" until opened', async ({ page }) => {
  const [open1, , closed2] = plant([{ ac: 9101 }, { ac: 9102, close: true }, { ac: 9103, close: true }]);
  await page.goto('/incidents');
  await expect(page.getByLabel('สถานะ')).toHaveValue('active');
  const first = page.locator('table.incident-cards').first();
  await expect(first.locator(`a[href="/incidents/${open1}"]`)).toBeVisible();
  await expect(page.locator(`a[href="/incidents/${closed2}"]`)).toHaveCount(0); // closed: not on the page yet
  const toggle = page.getByRole('button', { name: /^▸?\s*ปิดแล้ว \(\d+\)/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(page.locator(`a[href="/incidents/${closed2}"]`)).toBeVisible();
  await page.getByLabel('สถานะ').selectOption('all');
  await expect(page).toHaveURL(/state=all/);
  await expect(page.getByRole('button', { name: /ปิดแล้ว \(/ })).toHaveCount(0);
  await expect(page.locator(`a[href="/incidents/${closed2}"]`)).toBeVisible();
});

test('P8 + P9 desktop: warning before แจ้งช่าง when Telegram is not set up, the answer says how it was sent, and ซ่อมแล้ว on a still-abnormal target asks first', async ({ page }) => {
  const [id] = plant([{ ac: 9201, abnormal: true }]);
  const configured = (await (await page.request.get('/api/incidents/notify-channel')).json()).telegram;
  await page.goto(`/incidents/${id}`);
  if (configured) await expect(page.getByTestId('telegram-missing')).toHaveCount(0);
  else await expect(page.getByTestId('telegram-missing')).toContainText('โทรแจ้งช่างเอง');

  await page.getByRole('button', { name: 'แจ้งช่าง' }).click();
  await expect(page.getByTestId('state')).toHaveText('แจ้งช่างแล้ว');
  await expect(page.getByTestId('notify-result')).toContainText(configured ? 'แจ้งทาง Telegram แล้ว' : 'ยังไม่ได้ส่ง Telegram (ยังไม่ตั้งค่า) — โทรแจ้งช่างเอง');

  // the answer is saved on the timeline: a reload (or another staff opening the page) still says whether to phone the technician
  await page.reload();
  await expect(page.getByTestId('notify-result')).toContainText(configured ? 'แจ้งทาง Telegram แล้ว' : 'โทรแจ้งช่างเอง');
  await expect(page.getByText(configured ? 'แจ้งช่าง (ส่ง Telegram แล้ว)' : 'แจ้งช่าง (ไม่ได้ส่ง Telegram)')).toBeVisible();

  // still abnormal: the dialog comes first; ยกเลิก leaves it as it was
  await page.getByRole('button', { name: 'ซ่อมแล้ว' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('แอร์ยังผิดปกติอยู่ ปิดเหตุการณ์ไว้ก่อนไหม?');
  await dialog.getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('state')).toHaveText('แจ้งช่างแล้ว');
  // confirm: it closes
  await page.getByRole('button', { name: 'ซ่อมแล้ว' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'ปิดเหตุการณ์ไว้ก่อน' }).click();
  await expect(page.getByTestId('state')).toHaveText('ซ่อมแล้ว');
});

test('P9: a target that is normal again closes at once, with no question', async ({ page }) => {
  const [id] = plant([{ ac: 9301 }]); // no engine state = not abnormal
  await page.goto(`/incidents/${id}`);
  await page.getByRole('button', { name: 'ซ่อมแล้ว' }).click();
  await expect(page.getByTestId('state')).toHaveText('ซ่อมแล้ว');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test.describe('technician on a phone (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('P10: each incident is a two-line card - "type · target" over "centre · time · state" - and the page does not scroll sideways', async ({ page }) => {
    const [id] = plant([{ ac: 9401 }]);
    await page.goto('/incidents');
    const row = page.locator('tr', { has: page.locator(`a[href="/incidents/${id}"]`) });
    await expect(row).toBeVisible();
    const box = async (sel) => (await row.locator(sel).boundingBox());
    const type = await box('td[data-cell="type"]');
    const target = await box('td[data-cell="target"]');
    const time = await box('td[data-cell="time"]');
    const state = await box('td[data-cell="state"]');
    // line 1: type and target side by side
    expect(Math.abs(type.y - target.y)).toBeLessThan(6);
    expect(target.x).toBeGreaterThan(type.x);
    // line 2: time and state on one line, below line 1
    expect(time.y).toBeGreaterThan(type.y + type.height - 2);
    expect(Math.abs(time.y - state.y)).toBeLessThan(10);
    // the value column is not on the phone card
    await expect(row.locator('td[data-cell="value"]')).toBeHidden();
    const rowBox = await row.boundingBox();
    expect(rowBox.height).toBeLessThan(90); // two lines, not five
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('P8 + P9 on a phone: the warning and the dialog fit the screen', async ({ page }) => {
    const [id] = plant([{ ac: 9402, abnormal: true }]);
    await page.goto(`/incidents/${id}`);
    await page.getByRole('button', { name: 'แจ้งช่าง' }).click();
    await expect(page.getByTestId('state')).toHaveText('แจ้งช่างแล้ว');
    await page.getByRole('button', { name: 'ซ่อมแล้ว' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const b = await dialog.boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    await dialog.getByRole('button', { name: 'ยกเลิก' }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test('P9 desktop: an AC-zone incident asks too while any unit of the zone is still abnormal (the engine keeps one state per AC unit)', async ({ page }) => {
  const db = openDb(DB);
  let id;
  try {
    const svc = createIncidentsService({ db, bus: createEventBus(), clock: systemClock });
    svc.onSignal({ ruleKey: 'ac_zone_hotter', targetKind: 'ac_zone', targetId: 9301, signal: 'trigger', value: 27, detail: { acIds: [9301, 9302], codes: 'AC-91, AC-92' } });
    id = db.prepare("SELECT id FROM incidents WHERE type = 'ac_zone_hotter' AND target_id = 9301 ORDER BY id DESC LIMIT 1").get().id;
    db.prepare("INSERT OR REPLACE INTO rule_state(rule_key, target_kind, target_id, state) VALUES ('ac_zone_hotter','ac',9302,?)").run(JSON.stringify({ active: true }));
  } finally {
    db.close();
  }
  await page.goto(`/incidents/${id}`);
  await page.getByRole('button', { name: 'ซ่อมแล้ว' }).click();
  await expect(page.getByRole('dialog')).toContainText('แอร์ยังผิดปกติอยู่ ปิดเหตุการณ์ไว้ก่อนไหม?');
  await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(page.getByTestId('state')).toHaveText('เปิดอยู่');
});
