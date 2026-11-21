import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { storageStateFor, BASE_URL, seededIncidentId } from '../support.js';

// g1-false-alerts UI check — not part of the normal e2e run:
//   npx playwright test -c e2e/screenshots.config.js g1-false-alerts
// Telegram page (base URL + localhost warning) and the incident page of a recovered temperature incident (value it came back with).
const OUT = process.env.SHOTS_DIR ?? String.raw`G:\ITSC\_runs\shots\g1-false-alerts`;
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

for (const role of ['admin', 'staff']) {
  for (const [sizeName, viewport] of Object.entries(SIZES)) {
    test(`g1 shots ${role} ${sizeName}`, async ({ browser }) => {
      fs.mkdirSync(OUT, { recursive: true });
      const ctx = await browser.newContext({ storageState: storageStateFor(role), viewport, locale: 'th-TH', baseURL: BASE_URL });
      const page = await ctx.newPage();
      const tag = `${role}-${sizeName}`;
      const hscroll = [];
      const snap = async (name, full = true) => {
        await page.waitForTimeout(350);
        const over = await page.evaluate(() => { const el = globalThis.document.documentElement; return el.scrollWidth - el.clientWidth; });
        if (over > 0) hscroll.push(`${name}:${over}`);
        await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`), fullPage: full });
      };
      const go = async (url) => { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); };

      // --- Telegram page --------------------------------------------------------------------------------------------
      await go('/admin/telegram');
      if (role === 'admin') {
        await expect(page.getByTestId('local-link-warning')).toBeVisible(); // e2e PUBLIC_BASE_URL = http://localhost:3999
        await snap('telegram-warning');

        // a base URL a phone can reach: no warning
        await page.route('**/api/notifier/settings', async (route) => {
          const r = await route.fetch();
          await route.fulfill({ response: r, json: { ...(await r.json()), publicBaseUrl: 'http://192.168.137.1:5173', baseUrlIsLocal: false } });
        });
        await go('/admin/telegram');
        await expect(page.getByTestId('base-url')).toHaveText('http://192.168.137.1:5173');
        await expect(page.getByTestId('local-link-warning')).toHaveCount(0);
        await snap('telegram-ok');
        await page.unroute('**/api/notifier/settings');

        // test message sent while the links are still localhost: the result repeats the warning
        await page.route('**/api/notifier/settings', async (route) => {
          const r = await route.fetch();
          await route.fulfill({ response: r, json: { ...(await r.json()), tokenConfigured: true, chatId: '-1001234567890' } });
        });
        await page.route('**/api/notifier/test', (route) => route.fulfill(json({ ok: true })));
        await go('/admin/telegram');
        await page.getByRole('button', { name: 'ส่งข้อความทดสอบ' }).click();
        await expect(page.getByTestId('test-link-warning')).toBeVisible();
        await snap('telegram-test-sent-warning');
        await page.unroute('**/api/notifier/settings');
        await page.unroute('**/api/notifier/test');
      } else {
        await snap('telegram-forbidden'); // staff: admin-only page
      }

      // --- incident page: a recovered temperature incident shows the value it came back with --------------------------
      const id = seededIncidentId();
      await page.route(`**/api/incidents/${id}`, async (route) => {
        const r = await route.fetch();
        const body = await r.json();
        const inc = body.incident ?? body;
        const closedAt = inc.opened_at + 15 * 60000;
        const patched = {
          ...inc, state: 'auto_resolved', closed_at: closedAt, trigger_value: 26.1, detail: { ...(inc.detail ?? {}), clearValue: 25.8 },
          events: [...(inc.events ?? []), { id: 9001, at: closedAt, actor_user_id: null, actor_name: null, action: 'auto_resolved', note: null, channel: null }],
        };
        await route.fulfill({ response: r, json: body.incident ? { ...body, incident: patched } : patched });
      });
      await go(`/incidents/${id}`);
      await expect(page.getByTestId('clear-value')).toHaveText('25.8 °C (ตอนเปิด 26.1 °C)');
      await snap('incident-recovered');
      await page.unroute(`**/api/incidents/${id}`);

      // --- the other pages that show incidents / Telegram ------------------------------------------------------------
      await go(`/incidents/${id}`);
      await snap('incident-open');
      await go('/incidents?state=all');
      await snap('incidents-list');
      await go('/');
      await snap('dashboard');
      if (role === 'admin') {
        await go('/admin/system');
        await snap('system');
        await go('/admin/rules');
        await snap('rules');
      }
      fs.writeFileSync(path.join(OUT, `hscroll-${tag}.txt`), hscroll.join('\n') || 'none');
      expect(hscroll, `horizontal scroll on ${tag}`).toEqual([]);
      await ctx.close();
    });
  }
}
