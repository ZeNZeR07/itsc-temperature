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

## Sonnet แก้แล้ว
- ขาด (sensor full chain) → `flap.test.js`: `sensorChain()` (readings → minute.closed → engine → incidents → notifier): เงียบ 4 นาที = 1 incident + 1 ข้อความ, กลับมาแล้วเงียบอีกใน 10 นาที = incident เดิม re-open (flaps 1, timeline opened/auto_resolved/reopened) + สรุป 1 ข้อความ; เซนเซอร์ที่ส่งทุก 30 วินาที = 0 incident
- 1 (`เวลา:` ของ reopened) → `format.js`: kind `reopened` ใช้ `now` (เหมือน reminder) + test
- 2 (สรุปนับไม่ครบ) → `throttle.js` เก็บ `drops` ต่อ key (รวม drop ที่ส่งไปแล้วตอนเริ่มช่วง, รีเซ็ตเมื่อช่วงใหม่เริ่ม) ส่งเข้า `summarize`; test แก้เป็น 2 ครั้ง / 7 ครั้ง
- 3 (technician_requested นับต่อไม่หยุด) → `service.js`: clear ของกฎออฟไลน์ที่ไม่ใช่ `open` เก็บ `detail.onlineAt` (เหตุการณ์ยังเปิดอยู่, ไม่ส่ง Telegram); ถ้าหลุดอีกจะลบ `onlineAt` และตั้ง `offlineSince` ใหม่; `lib/incidents.js offlineSeconds` ใช้ `onlineAt` เป็นจุดสิ้นสุด (แสดง "หลุดนาน …") + tests backend/frontend
- 4 (ปัดนาที) → `formatDurationExact` (ไม่ปัด: "2 นาที 30 วินาที") ใช้ใน hint และสรุปกฎของหน้า RulesPage; e2e flap-protection.spec.js แก้ข้อความตาม
- 5 ("0 วินาที") → `format.js`: ถ้าวัดได้ 0 วินาที ตัดบรรทัดออก; test แก้จากที่เคย assert "0 วินาที"
- 6 (ห้อง → ศูนย์) → Telegram ใช้ "ศูนย์:" (message + summary) + tests
- UI 1 (แถว "ศูนย์ -" บนมือถือ) → `IncidentsPage`: เซลล์ศูนย์ของ gateway เป็น `hide-mobile`
- UI 2 (-5 วินาที) → ค่าที่ไม่ผ่านการตรวจแสดง "-" ทั้งสรุปและ hint
- UI 3 (เวลาหลุดล่าสุด) → `detail.lastReopenedAt` (service) ; หน้า detail มีช่อง "หลุดอีกครั้งล่าสุด <เวลา>" เมื่อ flaps > 0, หน้ารายการมี "หลุดอีกครั้ง N นาทีที่แล้ว" ใต้ "เปิดเมื่อ" (fallback ใช้ event reopened ล่าสุด)
- UI 4 (สรุปกฎยาว) → "แจ้งเมื่อ gateway ออฟไลน์ต่อเนื่อง 2 นาที · หลุดซ้ำใน 10 นาที = เหตุการณ์เดิม · Telegram ≤1/10 นาที" (เหลือ 4 บรรทัดบนมือถือ จากเดิม 6)
- ภาพ: `G:\ITSC\_runs\shots\t21-flap-protection` (70 PNG, seed เพิ่ม gateway แจ้งช่างที่กลับมาแล้ว) ตรวจ admin + staff 1280/390 แล้ว
- docs/user-guide.md อัปเดต

Checks: lint OK · npm test 582 + 754 + 25 passed · build OK · E2E 81 passed

## ตรวจซ้ำ (Opus)
- ตรวจ diff 7c48079 ทีละข้อ: ขาด (sensor chain) + ต้องแก้ 1–6 + UI 1–4 แก้ครบและมี test จริง (throttle นับ drop ทั้งช่วง, reopened ใช้ now, onlineAt, formatDurationExact, ไม่มี "0 วินาที", "ศูนย์:")
- Opus แก้เพิ่ม: `lib/incidents.js offlineSeconds` — เหตุการณ์แจ้งช่างที่อุปกรณ์กลับมาแล้ว (onlineAt) แล้วคนกดปิดทีหลัง เคยนับถึง closed_at → ตอนนี้จบที่ onlineAt (+ test); shots spec เพิ่มหน้า detail ของ gateway แจ้งช่างที่กลับมาแล้ว
- ภาพใหม่ (72 PNG, admin+staff, 1280/390): การ์ด gateway บนมือถือไม่มีแถว "ศูนย์ -", ค่าไม่ผ่านตรวจแสดง "-", "หลุดอีกครั้งล่าสุด" ในหน้า detail และใต้ เปิดเมื่อ ในรายการ, สรุปกฎสั้นลง, แจ้งช่างที่กลับมาแสดง "หลุดนาน 48 นาที" (ไม่นับต่อ)
- Checks: lint OK · npm test 582 + 754 + 25 passed · build OK · E2E 81 passed · shots 5/5
FINAL: OK
