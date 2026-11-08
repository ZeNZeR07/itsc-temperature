VERDICT: NEEDS_FIXES

# Review t12-sensor-lifecycle (Opus) — commit 5bf80ba (vs 2615130)

ครบตาม task เกือบทั้งหมด: ปุ่ม 2 แบบ + คำอธิบาย + confirm (ลบ = พิมพ์ชื่อ) ทั้ง 3 หน้า, admin-only, ผัง 2D/3D สีเทา “ปิดใช้” (`includeDisabled=1`),
hard/soft delete (migration 010 = เลขว่างถัดไป ถูกต้อง), ingest ข้าม deleted และไม่ rediscover, เพิ่ม MAC เดิม = restore,
auto-close ทุก trigger ผ่าน `closeForTarget` (timeline + ไม่ notify) + reminder loop ข้าม target ที่ไม่ live, gateway rename/retire/restore/auto-revive
(LWT Offline ไม่ revive), RBAC 403 staff/viewer, zod, audit, docs + spec อัปเดตแล้ว. estimator/heatmap/rules กรอง `state='active'` อยู่แล้ว (soft delete ตั้ง state `unassigned` + ล้าง x/y) — ตรวจแล้ว.

## ขาด
- audit ของการปิดอัตโนมัติมีแค่ “จำนวน” (`closedIncidents: n`) ไม่มี id ของเหตุการณ์ที่ถูกปิด → ตามรอยจาก audit log ไม่ได้ว่าปิดอันไหน

## ต้องแก้
1. `backend/src/modules/devices/routes.js:166,173,185,246` (+ ac delete) — audit detail เก็บแค่ `closedIncidents.length` — ใส่ array id (`closedIncidents: [ids]`) เหมือนกันทุก route + test ใน `sensorLifecycle.test.js`
2. `backend/src/modules/devices/repo.js:169` — hard delete ตัดสินจาก `registered===1 && !hasData` เท่านั้น: เซนเซอร์ที่ลงทะเบียนแล้วถูกปิดใช้งานตั้งแต่แรก (ingest ข้าม disabled → ไม่มี readings) แต่ gateway ได้ยินอยู่ (`gateway_id` ไม่ NULL) จะถูก hard delete แล้ว **ถูกค้นพบใหม่** เป็น “พบเซนเซอร์ใหม่จาก gateway” ขัดกับ task — เพิ่มเงื่อนไข `gateway_id IS NULL` (ไม่เคยถูกได้ยิน) ก่อน hard delete + test
3. `backend/src/modules/calibration/service.js:35` — `startSession` รับ sensor ที่ soft-delete แล้ว (`getSensor` ไม่เช็ค `deleted_at`) → admin เริ่มสอบเทียบเซนเซอร์ที่ลบแล้วผ่าน API ได้ — ตอบ `not_found` เมื่อ `deleted_at != null` + test
4. (เล็ก) `backend/src/modules/ingest/service.js:14` emit `gateway.revived` แต่ไม่มีผู้ฟัง/ไม่ส่ง realtime → หน้า /admin/system ไม่อัปเดตจนกว่าจะ reload; ถ้าตั้งใจ ให้เขียนไว้ใน spec, ไม่งั้นส่งต่อ realtime เหมือน `gateway.status`

หมายเหตุ (ไม่ต้องแก้): soft delete คง `room_id` ไว้ (ซ่อนด้วย `deleted_at` ทุกรายการ) ทำให้รายงาน/เหตุการณ์เก่าของศูนย์ยังผูกกับศูนย์ได้ — ถูกต้อง แต่ควรระบุใน spec §7.2 ว่าตั้งใจ

## Opus แก้แล้ว
- ไม่มี — ไม่พบส่วนที่ใช้งานไม่ได้หรือช่อง RBAC/ความปลอดภัย

Checks (Opus รันเอง): lint ✓ · npm test ✓ (backend 574, frontend 422, e2e-utils 9) · build frontend ✓ · Playwright 36/36 ✓

## Sonnet แก้แล้ว
- ขาด + ต้องแก้ #1 (audit ไม่มี id) → `devices/routes.js`: audit ของ sensor update/delete, AC update/delete, gateway retire เก็บ `closedIncidents` เป็น array id (API response ของ DELETE sensor ยังคืนจำนวนเหมือนเดิม); test เดิมปรับเป็นเช็ค `[id]` + เพิ่ม test ย้ายเซนเซอร์ออกศูนย์
- #2 (hard delete แล้วถูกค้นพบใหม่) → `devices/repo.js removeSensor`: hard delete เฉพาะ `registered=1 && gateway_id IS NULL && ไม่มีข้อมูล`; ที่ gateway เคยได้ยิน = soft delete เสมอ + test (`sensorLifecycle.test.js`) + spec §7.2 อัปเดตเงื่อนไข
- #3 (calibration เริ่มกับเซนเซอร์ที่ลบแล้ว) → `calibration/service.js startSession` ตอบ `not_found` เมื่อ `deleted_at != null` + test
- #4 (`gateway.revived` ไม่ส่ง realtime) → `realtime/socket.js` relay เป็น `gateway:revived` (+ test ใน `realtime.test.js`); `SystemPage.jsx` ฟังด้วย `useSocket` แล้วโหลดสถานะใหม่ (+ frontend test, ปรับ mock ใน `AppLayout.test.jsx`); spec ระบุแล้ว
- หมายเหตุ spec §7.2 (คง `room_id` ตอน soft delete) มีระบุอยู่แล้ว

Checks: lint ✓ · npm test ✓ (backend 575, frontend 425, simulator 9) · build frontend ✓ · Playwright 36/36 ✓

## ตรวจซ้ำ (Opus)
- #1 audit `closedIncidents` เป็น array id ครบทุก route (sensor update/delete, AC update/delete, gateway retire) + test ✓
- #2 `removeSensor` hard delete เฉพาะ `registered=1 && gateway_id IS NULL && ไม่มีข้อมูล` + test soft delete เมื่อ gateway เคยได้ยิน ✓
- #3 `calibration startSession` ตอบ `not_found` เมื่อ `deleted_at != null` + test ✓
- #4 `gateway.revived` → realtime `gateway:revived` + `SystemPage` โหลดใหม่ผ่าน `useSocket` + test backend/frontend ✓
- ไม่พบส่วนที่ใช้งานไม่ได้ ไม่ต้องแก้โค้ดเพิ่ม
- Checks (Opus รันเอง): lint ✓ · npm test ✓ (backend 575, frontend 425, simulator 9) · build frontend ✓ · Playwright 36/36 ✓
FINAL: OK
