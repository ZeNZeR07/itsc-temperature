VERDICT: NEEDS_FIXES

# Review t16-remove-centre-restore (Opus) — commit 91f9511

ฟีเจอร์ทำงานครบตามงาน: ไม่มี `POST /rooms/:id/restore` (404 ทุก role), `?archived=1` ถูกเพิกเฉย (คืนเฉพาะศูนย์ใช้งาน), RoomsPage ไม่มีกล่อง "ศูนย์ที่ลบแล้ว"/ปุ่มกู้คืน/ไม่ยิง `?archived=1`, dialog มี "ลบแล้วกู้คืนไม่ได้ (ประวัติและรายงานเดิมยังดูได้)" + พิมพ์ชื่อยืนยัน, notice "ลบศูนย์แล้ว", หน้าศูนย์ที่ลบไม่มีปุ่มกู้คืน (admin/staff), เหตุการณ์ยังแสดง "ITSC Corner Co-Working (ลบแล้ว)", archive/soft delete เดิมไม่เปลี่ยน, ไม่มี migration ใหม่, spec + user-guide อัปเดตแล้ว

## ขาด
- ไม่มี

## ต้องแก้
1. `frontend/src/lib/errors.js:8` — ข้อความ `not_archived: 'ศูนย์นี้ยังไม่ได้ถูกลบ'` เป็นโค้ดตายแล้ว (server ไม่ส่ง error นี้อีก) — ลบทิ้ง
2. `backend/src/modules/devices/routes.js:101` — `'already_archived','already_retired'` ขาดช่องว่างหลัง comma — แก้ format
3. `docs/superpowers/specs/2026-11-03-itsc-temperature-monitoring-design.md:263` — "`POST /api/rooms/:id/archive`— บันทึก" ขาดช่องว่างก่อน "—" — เติมช่องว่าง

## UI (ภาพหน้าจอ)
ภาพใน `G:\ITSC\_runs\shots\t16-remove-centre-restore\` (admin/staff × 1280/390): rooms-list, rooms-list-empty, centre-live, delete-dialog, after-delete-notice, centre-archived, centre1-archived, incidents, incidents-room1, incident-detail, dashboard, audit
1. หน้าศูนย์ที่ลบ `/admin/rooms/:id` (`admin-1280-centre-archived.png`, `staff-390-centre-archived.png`) — ลิงก์ "เหตุการณ์ของศูนย์นี้" ชิดกล่องเตือนสีเหลืองไม่มีระยะห่าง เพราะ `<Link>` (inline) อยู่ตรงใต้ `space-y-3` ได้ margin-top ไม่ทำงาน (`ArchivedCentre.jsx:12`) — ใส่ `className="block w-fit ..."` หรือห่อด้วย `<p>` + เพิ่ม unit test ถ้าทำได้

## Opus แก้แล้ว
- ไม่มี (ไม่มีส่วนที่ใช้งานไม่ได้)

Checks: lint ✓ · npm test ✓ (476 + 599 + 15) · build ✓ · E2E ✓ 46/46 (+1 สคริปต์ถ่ายภาพชั่วคราว ลบแล้ว ไม่ commit)

## Sonnet แก้แล้ว
- ต้องแก้ 1 (`errors.js` `not_archived` โค้ดตาย) → ลบบรรทัดออก (ไม่มีที่ใช้อื่น ตรวจด้วย grep)
- ต้องแก้ 2 (`devices/routes.js:101` ช่องว่างหลัง comma) → แก้เป็น `'already_archived', 'already_retired'`
- ต้องแก้ 3 (spec:263 ขาดช่องว่างก่อน "—") → เติมช่องว่าง
- UI 1 (ลิงก์ "เหตุการณ์ของศูนย์นี้" ชิดกล่องเตือน) → `ArchivedCentre.jsx` ใส่ `block w-fit` ให้ margin ของ `space-y-3` ทำงาน; เพิ่ม assertion ใน `archive.test.jsx` (red → green); ถ่ายภาพซ้ำ `G:\ITSC\_runs\shots\t16-remove-centre-restore\fix-{admin,staff}-{1280,390}-{centre-archived,rooms-list}.png` ระยะห่างถูกต้องแล้ว

Checks: lint ✓ · npm test ✓ (476 + 599 + 15) · build ✓ · E2E ✓ 46/46
