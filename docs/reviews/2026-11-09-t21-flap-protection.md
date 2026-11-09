VERDICT: NEEDS_FIXES

# Review t21-flap-protection (commit 0acef2b) — Opus, 2026-11-09
All 5 parts are there and work: grace (engine timer + rule_state `since`), re-open + `flaps`, per-target throttle + summary, queue cap 20, Thai offline text, rule params (zod 0–3600/0–1440, admin only, audit with values), simulator `--flap-ms`, docs. The flap loop test (600 × 1 s → 0 incidents, 0 messages) passes.

## ขาด
- No full-chain test for **sensors** (engine → incidents → notifier, throttle + reopen). Only the service level is covered (incidents.test.js "sensors use the same logic"). Add a sensor version of `chain()` in flap.test.js.

## ต้องแก้
1. backend/src/modules/notifier/format.js:165 — a `reopened` message prints `เวลา:` = the ORIGINAL `opened_at` (preview: reopened at 13:48 says 13:45) — use `now` for kind `reopened`.
2. backend/src/modules/notifier/index.js:226 — the summary counts only the held drops, not the drop already sent at the start of the window (flap.test.js:182 expects "1 ครั้ง" for 2 drops in 10 min) — count the drops in the whole window (keep a per-key counter in throttle.js).
3. frontend/src/lib/incidents.js:145 `offlineSeconds` — a `technician_requested` offline incident is never auto-resolved (service.js clear needs state `open`), so after the device is back the page keeps counting "ออฟไลน์มาแล้ว …" up to now (days). Fix: store `detail.onlineAt` on `clear` even when not open (or show the value at trigger time for non-open states), and test it.
4. format.js:117 `formatThaiDuration` and RulesPage summary round minutes (90 s → "2 นาที"; grace 150 s → "อย่างน้อย 3 นาที", see e2e flap-protection.spec.js:51). Use floor + seconds ("2 นาที 30 วินาที") at least for rule thresholds.
5. format.js:186 — "ออฟไลน์มาแล้ว 0 วินาที" can still appear (grace_s = 0, or a pre-t21 incident; flap.test.js:194 even asserts it). Omit the line or use `offlineSince` when the value is 0.
6. format.js:181/156 — the Telegram line is still "ห้อง:", but the web and the task call it centre ("ศูนย์"). Change it to "ศูนย์:" so both say the same thing.

## UI (ภาพหน้าจอ) — G:\ITSC\_runs\shots\t21-flap-protection
Checked (admin + staff, 1280 + 390): /, /incidents (all/active/gateway/sensor filters), incident detail (flapping gw, closed gw, pre-t21 gw, sensor offline, temp), /admin/rules (gateway + sensor cards, errors, saved toast), /admin/gateways, telegram-messages.txt.
1. admin-incidents-gateway-390.png — every gateway card has an empty row "ศูนย์ -", while the detail page hides the centre box for gateways. Hide that row on mobile cards for target_kind gateway.
2. admin-rules-gateway-error-390.png — with an invalid value the summary says "ออฟไลน์ต่อเนื่องอย่างน้อย -5 วินาที" and the hint says "(= -5 วินาที)". Show "-" when the value fails the check.
3. admin-incident-gw-flapping-1280.png — the header and box say "เปิดเมื่อ 25 นาทีที่แล้ว / 13:23", but the outage now being counted started at 13:43 (re-opened). Add "หลุดอีกครั้งล่าสุด <time>" to the box (and under the list's เปิดเมื่อ) when flaps > 0.
4. admin-rules-sensor-card-390.png — the gateway rule summary wraps to 6 lines on mobile. Shorten it (e.g. "แจ้งเมื่อ gateway ออฟไลน์ต่อเนื่อง 2 นาที · หลุดซ้ำใน 10 นาที = เหตุการณ์เดิม · Telegram ≤1/10 นาที").

## Opus แก้แล้ว
None needed: nothing was broken and I found no RBAC or security hole.

Checks: lint OK · npm test 577 + 748 + 25 passed · build OK · E2E 81 passed · shots spec 5/5 (70 PNG).
