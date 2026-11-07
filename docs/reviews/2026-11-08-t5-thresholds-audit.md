VERDICT: NEEDS_FIXES

# Review t5-thresholds-audit (87f9b31) — Opus, 2026-11-08
Overall works: PUT /api/settings/thresholds is admin-only + zod (0–50, gap ≥ 1, strict) + audited with from/to;
engine/readings/reports read settings live, so the change takes effect immediately; staff see the card read-only.
Audit filters are server-side, bound params, combine with `before`; dates use +07:00. No RBAC/security hole found.
Only small items remain.

## ขาด
- No E2E for either feature (admin edits range → heatmap/rules page shows the new range; audit filter narrows the table).

## ต้องแก้
1. backend/src/modules/system/routes.js — whole file converted LF → CRLF (diff shows 167 lines for ~20 real changes) — re-save as LF like the other files (see 5c6059a).
2. frontend/src/pages/admin/AuditPage.jsx:14 — `devices.sensor.create` (written by the backend) has no Thai label, so the new action dropdown shows a raw code for it — add `'devices.sensor.create': 'เพิ่มเซนเซอร์'` + test that every backend action code has a label.
3. backend/src/modules/settings/routes.js:25-28 — the two `settings.set` calls are not in one transaction, and saving identical values still writes a `settings.thresholds` audit row — wrap in `db.transaction`, skip write+audit (return 200) when nothing changed; test.
4. frontend/src/pages/admin/AuditPage.jsx:76/115 — while the date range is invalid the table still shows the old (unfiltered) rows with no hint — clear rows or show "ตัวกรองไม่ถูกต้อง" instead of stale data.
5. frontend/src/pages/admin/RulesPage.jsx:221 — TEMP_BOUNDS duplicated from the backend — acceptable, but keep the comment and consider returning bounds from /api/settings/public later (low).

## Opus แก้แล้ว
- None needed (nothing broken).

Checks: lint ✓ · npm test ✓ (319 + 389 + 9 passed) · build -w frontend ✓ · E2E ✓ 17/17 passed.

## Sonnet แก้แล้ว
- ขาด (E2E) → เพิ่ม `e2e/tests/thresholds-audit.spec.js`: admin แก้ช่วง 20–24 → การ์ดกฎแจ้งเตือนและ badge เกณฑ์บน Dashboard แสดงค่าใหม่ (ค่าเกินขอบถูกปฏิเสธ แล้วคืนค่า 18–26), audit log กรอง action `settings.thresholds` แล้วแถวลดลง, ช่วงวันที่ผิดแสดง "ตัวกรองไม่ถูกต้อง"
- 1 (CRLF) → `system/routes.js` แปลงกลับเป็น LF
- 2 (label) → เพิ่ม `'devices.sensor.create': 'เพิ่มเซนเซอร์'`; เทสสแกน `backend/src` หาทุก action code (`action: '…'`, `log(req, '…')`) แล้วเช็คว่า `actionLabel` มีครบ
- 3 (transaction / no-op) → `settingsRepo.setMany` ใช้ `db.transaction`; route ข้าม write+audit และตอบ 200 เมื่อค่าไม่เปลี่ยน; เทส atomic (`settingsRepo.test.js`) และเทส no-op (`thresholds.test.js`)
- 4 (stale rows) → เมื่อช่วงวันที่ไม่ถูกต้อง ซ่อนตารางและปุ่ม "โหลดเพิ่ม" แสดง "ตัวกรองไม่ถูกต้อง"; เทสเพิ่มแล้ว
- 5 → คง comment `TEMP_BOUNDS` ไว้ตามเดิม (ระดับ low ไม่ทำเพิ่ม)

Checks: lint ✓ · npm test ✓ (322 + 391 + 9) · build -w frontend ✓ · E2E ✓ 20/20

## ตรวจซ้ำ (Opus)
- ขาด E2E → มีแล้ว `e2e/tests/thresholds-audit.spec.js` 3 เทส (แก้ช่วง 20–24 → การ์ดกฎ + badge Dashboard, กรอง action, ช่วงวันที่ผิด) และคืนค่า 18–26 ใน `finally` ✓
- 1 CRLF → `system/routes.js` เป็น LF แล้ว (ไม่มี `\r`) ✓
- 2 label → `devices.sensor.create` มีแล้ว; เทสสแกน `backend/src` + action แบบ dynamic (`floorplan.*`, `incidents.*`) ครบทุกตัว ✓
- 3 transaction/no-op → `settingsRepo.setMany` ใช้ `db.transaction`; ค่าเดิมไม่เขียน/ไม่ audit; มีเทส atomic + no-op ✓
- 4 stale rows → ช่วงวันที่ผิดซ่อนตาราง/ปุ่มโหลดเพิ่ม แสดง "ตัวกรองไม่ถูกต้อง" (unit + E2E) ✓
- 5 TEMP_BOUNDS → คง comment ไว้ (low, ยอมรับได้); ไม่พบ 18/26 hardcode ใน src นอกจาก seed ใน migration ✓
- Checks: lint ✓ · npm test ✓ (322 + 391 + 9) · build -w frontend ✓ · E2E ✓ 20/20 — ไม่ต้องแก้โค้ดเพิ่ม
FINAL: OK
