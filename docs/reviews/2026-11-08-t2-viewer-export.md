VERDICT: NEEDS_FIXES

# Review: t2-viewer-export (b4e7c98) — Opus, 2026-11-08

Server `requireRole('viewer','staff','admin')` บน `summary.pdf` และ `readings.csv` ถูกต้อง, `requireAuth` ยังอยู่ (anonymous 401), audit `reports.export` ยังเขียนครบสำหรับ viewer, HistoryPage แสดงปุ่มให้ viewer, test backend (viewer 200 CSV/PDF + 401) และ frontend ครบ, คู่มือผู้ใช้อัปเดตแล้ว
ตรวจ RBAC: CSV มีแค่ avg/min/max ไม่มี temp_raw/ความชื้น/แบต/RSSI และ `/api/readings/history?bucket=raw` เปิดให้ viewer อยู่แล้ว → ไม่มีช่องโหว่ใหม่ (`/api/sensors/:id/raw` ยัง 403 สำหรับ viewer)

## ขาด
- spec ยังบอกว่า viewer export ไม่ได้ (ตาราง RBAC)
- ข้อความอธิบายบทบาทในหน้า ผู้ใช้ (admin) ยังเป็นของเดิม
- E2E มีแค่ staff export PDF ไม่มีกรณี viewer (ไม่บังคับ แต่ควรมี)

## ต้องแก้
1. `docs/superpowers/specs/2026-11-03-itsc-temperature-monitoring-design.md:262` — แถว `Export PDF/CSV` คอลัมน์ viewer ว่าง — ใส่ ✓ + หมายเหตุ "(ตัดสินใจ 2026-11-08, t2-viewer-export)" เหมือนหมายเหตุ t1-roles ที่บรรทัด 252
2. `frontend/src/pages/admin/UsersPage.jsx:17` — `viewer: 'ดูข้อมูลได้อย่างเดียว'` ไม่ตรงแล้ว (viewer ส่งออกได้) — เปลี่ยนเป็น เช่น `'ดูข้อมูลและส่งออกรายงาน CSV/PDF'`; บรรทัด 16 staff ปรับเป็น `'ดูข้อมูล ส่งออกรายงาน และกดแจ้งช่าง/ซ่อมแล้ว'` ได้ตามสะดวก; เพิ่ม/แก้ test ถ้ามี test ข้อความนี้
3. `e2e/tests/report.spec.js` — เพิ่ม test viewer (`storageStateFor('viewer')`) ดาวน์โหลด CSV หรือ PDF ได้ (ไม่บังคับ)

## Opus แก้แล้ว
- ไม่มี (ทุกอย่างทำงานได้, ไม่มีช่องโหว่ RBAC)

Checks: lint ✓ · npm test ✓ (302 + 357 + 9) · build frontend ✓ · E2E ✓ 16/16

## Sonnet แก้แล้ว
- ขาด/ต้องแก้ 1 (spec ตาราง RBAC) → `Export PDF/CSV` คอลัมน์ผู้เข้าชมใส่ ✓ + หมายเหตุ "(ตัดสินใจ 2026-11-08, t2-viewer-export)"
- ขาด/ต้องแก้ 2 (คำอธิบายบทบาทหน้าผู้ใช้) → `UsersPage.jsx` ROLE_HELP: viewer = 'ดูข้อมูลและส่งออกรายงาน CSV/PDF', staff = 'ดูข้อมูล ส่งออกรายงาน CSV/PDF และกดแจ้งช่าง/ซ่อมแล้ว'; เพิ่ม test `UsersPage role hint tells that a viewer can export reports` (เห็น fail ก่อนแก้)
- ขาด/ต้องแก้ 3 (E2E viewer) → `e2e/tests/report.spec.js` เพิ่ม viewer ดาวน์โหลด PDF ได้

Checks: lint ✓ · npm test ✓ (302 + 358 + 9) · build frontend ✓ · E2E ✓ 17/17

## ตรวจซ้ำ (Opus)
- ต้องแก้ 1: spec บรรทัด 262 `Export PDF/CSV` viewer = ✓ + หมายเหตุ t2-viewer-export ✓
- ต้องแก้ 2: `UsersPage.jsx` ROLE_HELP viewer/staff บอกว่าส่งออก CSV/PDF ได้ + test ใน `admin.test.jsx` ✓
- ต้องแก้ 3: E2E `report.spec.js` viewer ดาวน์โหลด PDF ได้ (ผ่านจริง) ✓
- server `requireRole('viewer','staff','admin')` ทั้ง summary.pdf/readings.csv, `requireAuth` ยังอยู่ (401), HistoryPage `canExport` รวม viewer, คู่มือผู้ใช้ตรง; ไม่พบปุ่มส่งออกที่อื่น
- Checks: lint ✓ · npm test ✓ (302 + 358 + 9) · build frontend ✓ · E2E ✓ 17/17
FINAL: OK
