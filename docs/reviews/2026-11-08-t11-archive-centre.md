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
