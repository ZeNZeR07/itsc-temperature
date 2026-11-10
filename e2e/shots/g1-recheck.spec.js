import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL, seededIncidentId } from '../support.js';

// g1-reports-dashboard final re-check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js g1-recheck
// States the main g1 shot spec does not reach: offline incidents (still offline / ended), the coverage setting saved
// + its audit row, the coverage field's validation error, the 7-day card with AC names and with no data.
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g1-reports-dashboard\recheck2`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const H = 3600;

const offlineRows = (base, now) => [
  { ...base, id: 9001, type: 'sensor_offline', state: 'open', trigger_value: 120, opened_at: now - (6 * 24 + 8) * H * 1000, closed_at: null, detail: null },
  { ...base, id: 9002, type: 'sensor_offline', state: 'auto_resolved', trigger_value: 120, opened_at: now - 2 * H * 1000, closed_at: now - (2 * H - 300) * 1000, detail: null },
  { ...base, id: 9003, type: 'gateway_offline', state: 'technician_requested', trigger_value: 120, opened_at: now - 4 * H * 1000, closed_at: null, detail: { onlineAt: now - H * 1000 } },
];

test('g1 re-check screenshots', async ({ browser, request }) => {
  fs.mkdirSync(OUT, { recursive: true });
  const incidentId = seededIncidentId();
  for (const role of ['admin', 'staff']) {
    for (const [sz, viewport] of Object.entries(SIZES)) {
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
      const page = await ctx.newPage();
      const snap = async (name, fullPage = true) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, `${role}-${sz}-${name}.png`), fullPage }); };
      const now = Date.now();

      // incidents list with offline incidents: ongoing / ended (auto) / back online while a technician is requested
      await page.route('**/api/incidents?*', async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        await route.fulfill({ response: res, json: { incidents: [...offlineRows(body.incidents[0], now), ...body.incidents] } });
      });
      await page.goto('/incidents');
      await expect(page.getByText('ออฟไลน์มาแล้ว 6 วัน 8 ชม.')).toBeVisible();
      await expect(page.getByText('ออฟไลน์นาน 7 นาที')).toBeVisible();
      await expect(page.getByText(/ออฟไลน์นาน 3 ชม\./)).toBeVisible();
      await snap('incidents-offline');
      await page.unrouteAll({ behavior: 'ignoreErrors' });

      // one ended offline incident, detail page
      await page.route(`**/api/incidents/${incidentId}`, async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        await route.fulfill({ response: res, json: { incident: { ...offlineRows(body.incident, now)[1], id: incidentId, notes: body.incident.notes ?? [] } } });
      });
      await page.goto(`/incidents/${incidentId}`);
      await page.waitForLoadState('networkidle').catch(() => {});
      await snap('incident-detail-offline-ended');
      await page.unrouteAll({ behavior: 'ignoreErrors' });

      // 7-day card: AC names
      await page.route('**/api/dashboard/week*', async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        await route.fulfill({ response: res, json: { ...body, topAc: [{ acId: 1, code: 'AC-2', name: 'แอร์ห้องประชุมใหญ่ฝั่งหน้าต่าง', count: 4 }, { acId: 2, code: 'AC-1', name: 'AC-1', count: 1 }] } });
      });
      await page.goto('/');
      await expect(page.getByText('แอร์ห้องประชุมใหญ่ฝั่งหน้าต่าง (AC-2)')).toBeVisible();
      await snap('dashboard-acnames');
      await page.unrouteAll({ behavior: 'ignoreErrors' });

      if (role === 'admin') {
        await page.goto('/admin/rules');
        const card = page.getByTestId('thresholds-card');
        const cov = card.getByLabel(/ข้อมูลขั้นต่ำก่อนแสดง/);
        await cov.fill('150');
        await card.getByRole('button', { name: /บันทึก/ }).click();
        await expect(card.getByText('ต้องอยู่ระหว่าง 0 ถึง 100')).toBeVisible();
        await card.screenshot({ path: path.join(OUT, `${role}-${sz}-rules-coverage-error.png`) });
        await cov.fill('40');
        await card.getByRole('button', { name: /บันทึก/ }).click();
        await expect(page.getByText('บันทึกเกณฑ์อุณหภูมิแล้ว')).toBeVisible();
        await snap('rules-coverage-saved', false);
        await page.goto('/admin/audit');
        await page.waitForLoadState('networkidle').catch(() => {});
        await snap('audit-thresholds-row');
        // restore
        await cov.isVisible().catch(() => {});
        const r = await ctx.request.put('/api/settings/thresholds', { data: { temp_min: 18, temp_max: 26, coverage_min_pct: 50 } });
        expect(r.ok()).toBe(true);
      }
      await ctx.close();
    }
  }
});
