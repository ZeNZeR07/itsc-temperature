import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL, seededIncidentId } from '../support.js';

// g1-reports-dashboard UI check (not part of the normal e2e run):
//   npx playwright test -c e2e/screenshots.config.js g1-reports-dashboard
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g1-reports-dashboard`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const DAY = 86_400_000;

// problem states for the overview are faked at the API so every wording can be seen without breaking the live e2e data
const SCENARIOS = {
  live: {},
  mixed: {
    latest: (list) => list.map((s, i) => (i === 0 ? { ...s, temp: 31.4, inRange: false } : i === 2 ? { ...s, online: false, ts: Date.now() - 6 * DAY } : s)),
  },
  alloffline: {
    latest: (list) => list.map((s) => ({ ...s, online: false, ts: Date.now() - (6 * DAY + 8 * 3600_000) })),
    summary: (s) => ({ ...s, onlineSensors: 0, avgTemp: null }),
  },
  lowcoverage: {
    week: (w) => ({ ...w, inRangePct7d: 100, coveragePct: 4.2, incomplete: true, coverageMinPct: 50 }),
    summary: (s) => ({ ...s, inRangePct24h: 100, coveragePct24h: 8, coverageMinPct: 50, enoughData: false }),
  },
  // under 1% of the period: "ครบ <1%", never "ครบ 0%"
  tinycoverage: {
    week: (w) => ({ ...w, inRangePct7d: 100, coveragePct: 0.2, incomplete: true, coverageMinPct: 50 }),
    summary: (s) => ({ ...s, inRangePct24h: 100, coveragePct24h: 0.3, coverageMinPct: 50, enoughData: false }),
  },
  // no readings in 7 days: one line, not three
  nodata: {
    week: (w) => ({ ...w, inRangePct7d: null, coveragePct: 0, incomplete: true, incidentsOpened: 0, incidentsStillOpen: 0, topAc: [] }),
  },
  // every sensor fine: green only without open incidents, yellow with them
  okclear: {
    latest: (list) => list.map((s) => ({ ...s, online: true, inRange: true, ts: Date.now() })),
    summary: (s) => ({ ...s, openIncidents: 0 }),
  },
  okopen: {
    latest: (list) => list.map((s) => ({ ...s, online: true, inRange: true, ts: Date.now() })),
    summary: (s) => ({ ...s, openIncidents: 3 }),
  },
};

async function fake(page, sc) {
  // the live socket would overwrite the faked sensors with the simulator's readings
  await page.route('**/socket.io/**', (route) => route.abort());
  const patch = async (pattern, fn) => {
    if (!fn) return;
    await page.route(pattern, async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      await route.fulfill({ response: res, json: fn(body) });
    });
  };
  await patch('**/api/readings/latest*', sc.latest ? (b) => ({ ...b, sensors: sc.latest(b.sensors) }) : null);
  await patch('**/api/dashboard/summary*', sc.summary);
  await patch('**/api/dashboard/week*', sc.week);
}

test('g1 screenshots', async ({ browser }) => {
  fs.mkdirSync(OUT, { recursive: true });
  const incidentId = seededIncidentId();
  for (const role of ['admin', 'staff', 'viewer']) {
    for (const [sz, viewport] of Object.entries(SIZES)) {
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
      const page = await ctx.newPage();
      const snap = async (name, fullPage = true) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(OUT, `${role}-${sz}-${name}.png`), fullPage }); };
      for (const [name, sc] of Object.entries(SCENARIOS)) {
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await fake(page, sc);
        await page.goto('/');
        await expect(page.getByTestId('status-bar')).toBeVisible();
        await expect(page.getByTestId('sensor-card').first()).toBeVisible();
        await snap(`dashboard-${name}`);
        if (name === 'live') {
          // the collapsed list opened
          await page.getByText(/ตารางค่าล่าสุดของทุกเซนเซอร์/).click();
          await snap('dashboard-live-table-open');
        }
      }
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.goto('/incidents');
      await page.waitForLoadState('networkidle').catch(() => {});
      await snap('incidents');
      await page.goto(`/incidents/${incidentId}`);
      await page.waitForLoadState('networkidle').catch(() => {});
      await snap('incident-detail');
      if (role !== 'viewer') {
        await page.goto('/admin/rules');
        await page.waitForLoadState('networkidle').catch(() => {});
        await expect(page.getByTestId('thresholds-card')).toBeVisible();
        await snap('rules');
        await page.getByTestId('thresholds-card').screenshot({ path: path.join(OUT, `${role}-${sz}-rules-thresholds-card.png`) });
      }
      if (role === 'admin') {
        await page.goto('/admin/audit');
        await page.waitForLoadState('networkidle').catch(() => {});
        await snap('audit');
        // the action dropdown, open: Thai labels only
        const sel = page.getByLabel('การกระทำ');
        const labels = await sel.locator('option').allTextContents();
        fs.writeFileSync(path.join(OUT, `admin-${sz}-audit-options.txt`), labels.join('\n'), 'utf8');
        expect(labels.some((l) => /[a-z]+\.[a-z_]+/.test(l))).toBe(false); // no English code in any visible label
        expect(new Set(labels).size).toBe(labels.length); // no two options read the same
      }
      await ctx.close();
    }
  }
  // the PDF report: text of the incident + per-sensor tables
  const ctx = await browser.newContext({ storageState: storageStateFor('staff'), baseURL: BASE_URL });
  const now = Date.now();
  const res = await ctx.request.get(`/api/reports/summary.pdf?roomId=1&from=${now - 7 * DAY}&to=${now}`);
  expect(res.ok()).toBe(true);
  fs.writeFileSync(path.join(OUT, 'report.pdf'), await res.body());
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(await res.body()) }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((it) => it.str).join('|') + '\n';
  fs.writeFileSync(path.join(OUT, 'report-text.txt'), text, 'utf8');
  expect(text).toContain('ความครบถ้วนของข้อมูล');
  expect(text).not.toMatch(/temp_out_of_range|sensor_offline|หายเอง/);
  await ctx.close();
});
