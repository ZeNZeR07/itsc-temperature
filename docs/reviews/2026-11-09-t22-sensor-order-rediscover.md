VERDICT: NEEDS_FIXES

# Review t22-sensor-order-rediscover (commit 44cf977) — Opus, 2026-11-09
All 4 parts work: `added_at` + backfill, one shared comparator (`shared/sensorOrder.js`) used by the API and every list, delete → heard again → back in "พบเซนเซอร์ใหม่" with the same look and flow, wipe checkbox (off by default, admin only, audited with counts), docs. The E2E flow (add A, add B, delete A, A heard → re-add with wipe → after B) passes.

## ขาด
- Nothing big. The shots spec never shows the state AFTER a re-add (the re-added sensor last in the table and in the centre page) or the success message. Add those two screenshots.

## ต้องแก้
1. backend/src/modules/devices/lifecycle.js:38 — `wipeHistory` on PATCH is accepted for ANY unregistered sensor, including a first discovery (`old_history` 0) that the UI never offers it for. Use the same rule as `/sensors/history-info` (`deleted_at` set OR `old_history = 1`), otherwise return `wipe_not_allowed`. Add a test.
2. backend/src/modules/ingest/service.js:31 — `getSensorByMac` is now run a second time for EVERY reading (hot path) only to learn "was deleted". Have `ensureSensor` return `{ sensor, rediscovered }` (or a flag on the row) instead.
3. docs/user-guide.md:108 — the "กลับมา" row of the delete column still says only "เพิ่ม MAC เดิม … ระบบกู้ข้อมูลเดิมกลับมา". Add that it comes back in "พบเซนเซอร์ใหม่" by itself if a gateway still hears it, and that you can tick "ล้างประวัติเดิม".

## UI (ภาพหน้าจอ) — G:\ITSC\_runs\shots\t22-sensor-order-rediscover (46 PNG)
Checked (admin + staff, 1280 + 390): /admin/sensors (table, discovered box, add form with the box off/on, typed MAC, first discovery, ⋯ on the first and last row), sensor detail + delete dialog, /admin/rooms/1 (lists + add form with wipe), dashboard, /history, /calibration, floor plan, /admin/audit. Order is the same everywhere. Menus are not clipped. Staff sees no add or wipe controls.
1. admin-desktop-sensors-add-form-wipe-on.png — "มีประวัติเดิม 9/11/2569 14:32 → 9/11/2569 14:32": the date is repeated when from and to are on the same day, and the span is 0 min. Show "9/11/2569 14:32 → 14:32" for the same day. Also always show the minute count ("รายนาที 0 นาที" is hidden now, so the "number of minutes" from the task is missing when there are no 1-minute rows).
2. admin-desktop-audit.png — the rediscover row shows "gatewayId: 2". Show the gateway name or topic, like other rows show names.
3. admin-desktop-sensors-add-form-first-discovery.png vs admin-desktop-centre-add-form-wipe.png — "เพิ่มเข้าระบบ" on /admin/sensors leaves the name empty, but "เพิ่มเข้าศูนย์นี้" on the centre page pre-fills it with the label (MI_X). The same action should behave the same way (this was already so before t22, but rediscovered sensors now use this path often).
4. admin-phone-sensor-delete-dialog.png / sensor detail — DELETE_HELP is now 3 clauses joined by two "—" (very long under the button, and it repeats the dialog). Shorten it, e.g. "ใช้เมื่อทิ้งไปแล้ว เปลี่ยนตัวใหม่ หรือใส่ MAC ผิด · ถ้า gateway ยังได้ยินจะกลับมาที่ “พบเซนเซอร์ใหม่” (ของห้องอื่นใช้ “ปิดใช้ชั่วคราว”)".

## Opus แก้แล้ว
- **The live dev server would not start**: the dev DB had already applied an early `017_sensor_added_at.sql` (only `added_at`, recorded 14:15), and the committed 017 later added `old_history`. 017 never runs again, so `createDevicesRepo` failed with `no such column: old_history` (checked on a copy of backend/data/itsc.sqlite). Fix: `old_history` moved to the new `018_sensor_old_history.sql`, plus a test "a DB that already applied the early 017 … boots". A copy of the dev DB now runs 018 and the repo starts. Commit 2624ca9: fix(t22-sensor-order-rediscover): move old_history to migration 018 so the dev DB (017 already applied) starts.
- Note for the user: the dev server (3001) was not running during this review. The next start runs 018. Sensor a4c138ea7953 is now named "ทดลอง2" (id 2). A wipe removes ALL its history, including the real data after 13:18. There is no partial wipe.

Checks (after the fix): lint OK · npm test 600 + 762 + 25 passed · build OK · E2E 82 passed · shots spec 1/1 (46 PNG)

## Sonnet แก้แล้ว
- ขาด (ภาพหลัง re-add) → `e2e/shots/t22-sensor-order-rediscover.spec.js` เพิ่มการ re-add ผ่าน UI แล้วถ่าย `admin-desktop-readd-success`, `*-sensors-after-readd`, `*-centre-after-readd` (desktop + phone); เซนเซอร์ที่เพิ่มกลับอยู่ท้ายตารางทั้งสองหน้า
- ต้องแก้ 1 (lifecycle.js) → PATCH `wipeHistory` ใช้กฎเดียวกับ history-info: ต้อง `registered = 0` และ `old_history = 1` ไม่งั้น `wipe_not_allowed` (400); เทสใหม่ใน `sensorRediscover.test.js` (first discovery ถูกปฏิเสธ, rediscovered ผ่าน)
- ต้องแก้ 2 (ingest/service.js) → `repo.ensureSensor` ใส่ `rediscovered: true` บนแถวที่คืนเมื่อเรียกครั้งที่ทำให้กลับมา; ingest เลิกเรียก `getSensorByMac` ซ้ำทุก reading; เทส: spy ยืนยันว่าไม่ถูกเรียก + เทสธง `rediscovered`
- ต้องแก้ 3 (user-guide.md) → แถว "กลับมา" บอกว่ากลับมาที่ "พบเซนเซอร์ใหม่" เองถ้า gateway ยังได้ยิน และติ๊ก "ล้างประวัติเดิมของเซนเซอร์นี้" ได้ (เหตุการณ์เก่าไม่ถูกลบ)
- UI 1 (WipeHistoryOption) → วันเดียวกันเขียนวันที่ครั้งเดียว "9/11/2569 14:32 → 14:32"; แสดง "รายนาที N นาที" และ "ค่าดิบ N แถว" เสมอ (แม้เป็น 0); เทส `historySummary`
- UI 2 (audit) → audit ของ rediscover บันทึก `gateway: <ชื่อ>` แทน `gatewayId`; หน้า audit แสดงป้าย "gateway"; เทสตรวจว่าไม่มี `gatewayId`
- UI 3 (prefill) → "เพิ่มเข้าระบบ" ที่ /admin/sensors เติมชื่อด้วย label (เช่น MI_X) เหมือน "เพิ่มเข้าศูนย์นี้"; เทสใหม่ + แก้เทสเก่าใน `sensors.test.jsx` ที่สมมติว่าช่องชื่อว่าง
- UI 4 (DELETE_HELP) → ย่อเหลือ "ใช้เมื่อทิ้งไปแล้ว เปลี่ยนตัวใหม่ หรือใส่ MAC ผิด · ถ้า gateway ยังได้ยินจะกลับมาที่ “พบเซนเซอร์ใหม่” (ของห้องอื่นใช้ “ปิดใช้ชั่วคราว”)"

Checks: lint OK · npm test 602 + 764 + 25 passed · build OK · E2E 82 passed · shots spec 1/1 (51 PNG, G:\ITSC\_runs\shots\t22-sensor-order-rediscover, เปิดดูแล้ว)

## ตรวจซ้ำ (Opus)
- ต้องแก้ 1–3 แก้จริง: PATCH `wipeHistory` ต้อง `registered=0` + `old_history=1` (เทส first discovery → 400) · ingest ใช้ธง `rediscovered` จาก `ensureSensor` ไม่ lookup ซ้ำ · user-guide แถว "กลับมา" ครบ
- UI 1–4 + ภาพหลัง re-add ตรวจจากภาพใหม่ 51 PNG แล้ว: "10/11/2569 15:06 → 15:06 · ค่าดิบ 5 แถว · รายนาที 0 นาที", audit แสดง "gateway: Gateway t22", เพิ่มเข้าระบบเติมชื่อ label, DELETE_HELP สั้นลง, เซนเซอร์ที่เพิ่มกลับอยู่ท้ายทั้งหน้าเซนเซอร์และหน้าศูนย์ เมนู ⋯ แถวสุดท้ายไม่ถูกตัด
- Opus แก้เพิ่ม: พอเติมชื่อ label ให้ (UI 3) ฟอร์มขึ้น "มีเซนเซอร์ชื่อนี้ในศูนย์เดียวกันแล้ว" เตือนชื่อซ้ำกับตัวมันเอง/เซนเซอร์ที่ยังไม่ได้เพิ่ม → นับเฉพาะเซนเซอร์ที่เพิ่มแล้วและ MAC อื่น (`SensorsPage.jsx` dupName) + เทสใน `sensorRediscover.test.jsx`; ภาพใหม่ไม่มีคำเตือนแล้ว
- Checks: lint OK · npm test 602 + 765 + 25 passed · build OK · E2E 82 passed · shots 1/1 (51 PNG)
FINAL: OK
