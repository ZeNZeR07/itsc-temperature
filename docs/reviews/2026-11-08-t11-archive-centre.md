VERDICT: NEEDS_FIXES

# Review t11-archive-centre (Opus) — commit 75745bb (since 0121522)

ภาพรวมดี: migration 007, repo/route/RBAC/audit, ปิดเหตุการณ์ผ่าน incident_events (ไม่มี incident.notify), ปลดเซนเซอร์ (คง offset/disabled), rules/estimator ข้าม, typed-name confirm, รายการกู้คืน, fallback ของ picker, E2E ครบ, docs + spec 7.1 อัปเดตแล้ว

## ขาด
- รายงาน PDF ของศูนย์ที่ลบ "เปิดได้" แต่ไม่มีข้อมูล (ดู ต้องแก้ 1) — task: old readings/reports must still open
- ไม่มีเทสว่า PDF ของศูนย์ที่ลบยังมีข้อมูลเซนเซอร์/เหตุการณ์ (เทสตอนนี้เช็คแค่ status 200)

## ต้องแก้
1. backend/src/modules/reports/routes.js:61 และ :47 — summary.pdf ใช้ `listSensors({ roomId })` และ `s.room_id = @room` → หลังลบศูนย์ เซนเซอร์ถูกปลด (room_id NULL) ทำให้ PDF ของศูนย์ที่ลบไม่มีตารางเซนเซอร์/รายวัน และไม่มีเหตุการณ์ของเซนเซอร์เลย — แก้: ตอน archive เก็บรายชื่อ sensor id ที่ปลด (เช่นตาราง `room_archive_sensors` ใน migration ใหม่ หรือ detail ของ audit ที่ query ได้) แล้วให้ PDF ของศูนย์ที่ลบใช้รายชื่อนั้น; ฝั่ง incidents ใช้ `ROOM_OF`/`json_extract(detail,'$.roomId')` แบบเดียวกับ incidents/service.js + เทส
2. backend/src/modules/devices/routes.js:211, :216 — PATCH/DELETE `/ac-units/:id` ของแอร์ในศูนย์ที่ลบยังทำได้ (ไม่ 409 `room_archived` ต่างจาก PATCH room/ac create) — แก้: เช็ค room ของแอร์ live ก่อน + เทส
3. backend/src/modules/floorplan/routes.js:31, :60 — อัปโหลด/ลบไฟล์ผังของศูนย์ที่ลบได้ — แก้: 409 `room_archived` เหมือนข้อ 2 + เทส
4. frontend/src/pages/admin/CentrePage.jsx:84 — หน้าศูนย์ที่ลบบอก "ข้อมูลย้อนหลังยังดูได้" แต่ไม่มีลิงก์ไปที่ใด — แก้: ใส่ลิงก์ "เหตุการณ์ของศูนย์นี้" (`/incidents?roomId=`) และ admin มีปุ่ม "กู้คืน" ตรงนี้ได้เลย
5. (เล็ก) commit เปลี่ยน line ending ไฟล์เดิมที่ปน LF/CRLF ให้เป็น CRLF ทั้งไฟล์ (diff ดิบ ~4.6k บรรทัด จริง ~920) → ครั้งหน้าอย่า normalise ไฟล์ที่ไม่เกี่ยว (หรือเพิ่ม `.gitattributes` เป็นงานแยก)

## Opus แก้แล้ว
- ไม่มี — ไม่พบส่วนที่พัง/รู RBAC (staff/viewer 403 ทุก endpoint รวม `?archived=1`, ไม่ login 401)

Checks (Opus รันเอง): lint ✓ · npm test ✓ (backend 379, frontend 557, simulator 9) · build ✓ · playwright 34/34 ✓ (รวม archive-centre.spec)

## Sonnet แก้แล้ว
- **ต้องแก้ 1 + ขาด 1/2 (PDF ของศูนย์ที่ลบว่าง)** → migration `008_room_archive_sensors.sql` (ตาราง `room_archive_sensors`); `repo.unassignRoomSensors` บันทึกรายชื่อเซนเซอร์ก่อนปลด (แทนที่ค่าเก่าทุกครั้ง) + `archivedSensorIds`; `reports/routes.js` summary.pdf และ readings.csv ของศูนย์ที่ลบใช้รายชื่อนั้น (ข้อมูลถึง `archived_at`) และเหตุการณ์จับด้วย `json_extract(detail,'$.roomId')`; audit ของ export มี `sensors` count เทสเช็คว่า sensors=1/incidents=1 (ไม่นับของห้องอื่น) + CSV มีชื่อเซนเซอร์เก่า + db.test ของ 008
- **ต้องแก้ 2 (แอร์)** → `devices/routes.js` PATCH/DELETE `/ac-units/:id` เช็คศูนย์ของแอร์: ศูนย์ที่ลบ → 409 `room_archived`, ไม่พบ → 404; เทส (รวมแก้ได้อีกหลังกู้คืน)
- **ต้องแก้ 3 (ไฟล์ผัง)** → `floorplan/routes.js` upload/delete → 409 `room_archived` (GET ยังอ่านได้); เทสไฟล์ยังอยู่
- **ต้องแก้ 4 (UI)** → `centre/ArchivedCentre.jsx`: ลิงก์ “เหตุการณ์ของศูนย์นี้” (`/incidents?roomId=`) + ปุ่ม “กู้คืนศูนย์นี้” (admin เท่านั้น) → ไป `/admin/rooms` พร้อม notice กู้คืน; เทส admin/staff/viewer
- **ต้องแก้ 5 (line ending)** → รอบนี้แก้ไฟล์โดยคง CRLF/LF เดิมของแต่ละไฟล์ ไม่ normalise
- docs/user-guide.md + spec (ตาราง `room_archive_sensors`, 409 เพิ่ม, รายงาน) อัปเดต

Checks: lint ✓ · npm test ✓ (backend 384, frontend 560, simulator 9) · build ✓ · playwright 34/34 ✓

## ตรวจซ้ำ (Opus)
- ต้องแก้ 1–4 + ขาด 1/2 แก้จริงแล้ว (ตรวจ diff 3fcdc04): PDF/CSV ของศูนย์ที่ลบมีเซนเซอร์/เหตุการณ์เดิม, แอร์และไฟล์ผังของศูนย์ที่ลบ 409 `room_archived`, หน้าศูนย์ที่ลบมีลิงก์เหตุการณ์ + ปุ่มกู้คืน (admin เท่านั้น) · ข้อ 5: รอบนี้ไม่ normalise line ending
- พบเพิ่ม: ลบ → กู้คืน → ลบซ้ำ ล้าง `room_archive_sensors` ทิ้ง (เซนเซอร์ไม่ถูกผูกคืน) → รายงานศูนย์ที่ลบว่างอีก และเทสเดิมยืนยันพฤติกรรมนี้
- Opus แก้แล้ว (b125796): migration 009 `until_ts`, สะสมสมาชิกทุกรอบ (upsert), PDF/CSV ใช้ข้อมูลแต่ละเซนเซอร์ถึงเวลาที่ออกจากศูนย์ + เทส 2 ตัว (ตรวจ mutation ว่าเทส CSV จับได้จริง) + spec
- ข้อจำกัดที่ยอมรับ: ศูนย์ที่กู้คืนแล้วรายงานช่วงก่อนลบไม่รวมเซนเซอร์เดิม (เหมือนการย้ายเซนเซอร์ทั่วไป)
- Checks: lint ✓ · npm test ✓ (backend 385, frontend 560, simulator 9) · build ✓ · playwright 34/34 ✓
FINAL: OK
