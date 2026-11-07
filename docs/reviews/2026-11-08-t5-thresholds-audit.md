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
