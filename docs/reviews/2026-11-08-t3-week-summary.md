VERDICT: NEEDS_FIXES

# Review t3-week-summary (af77654) — Opus

ฟีเจอร์ทำงานครบตามงาน: `GET /api/dashboard/week?roomId=` (zod, requireAuth = ทุก role), % ในเกณฑ์ 7 วันจาก readings_1m + coverage/หมายเหตุข้อมูลไม่ครบ, จำนวนเหตุการณ์ + ยังไม่ปิด, แอร์ top 3 (code + จำนวน, "ไม่มี"), ลิงก์ `/incidents?roomId=&from=` และหน้า incidents รองรับ `from` แล้ว. ไม่มี % ความมั่นใจ, อ่าน 18/26 จาก settings, test ใช้ fake clock. การนับห้องตรงกับ ROOM_EXPR ของหน้า incidents.

## ขาด
- ไม่มี test ปุ่ม "ล้างตัวกรองช่วงเวลา" ในหน้า incidents (ลบ `from` ออกจาก URL แล้วโหลดใหม่)

## ต้องแก้
1. `backend/src/modules/readings/repo.js`, `readings/routes.js`, `frontend/src/pages/DashboardPage.jsx`, `DashboardPage.test.jsx`, `IncidentsPage.jsx`, `incidents.test.jsx` — commit แปลง line ending ทั้งไฟล์จาก LF → CRLF (diff +1228/−980 ทั้งที่แก้จริง ~250 บรรทัด, ทำ blame/review พัง) — แปลงกลับเป็น LF (เช่น `dos2unix` หรือ ตั้ง editor เป็น LF) แล้ว commit แยก "chore: restore LF line endings"; พิจารณาเพิ่ม `.gitattributes` `* text=auto eol=lf`
2. `frontend/src/pages/DashboardPage.jsx:84` — `/api/dashboard/week` ล้มเหลว → `.catch(() => {})` ทำให้การ์ดค้าง "กำลังโหลด..." ตลอด — เก็บ error แล้วให้ WeekCard แสดง "โหลดสรุป 7 วันไม่สำเร็จ" (+ test)
3. `backend/src/modules/readings/repo.js:136` — `expected = sensors.length * 7 วัน` ไม่สนว่าเซนเซอร์เพิ่งติดตั้ง → ห้องที่เพิ่งเพิ่มเซนเซอร์จะขึ้น "ข้อมูลไม่ครบ … (เซนเซอร์ออฟไลน์บางช่วง)" ทั้งสัปดาห์ ซึ่งเหตุผลผิด — ตาราง sensors ไม่มีวันติดตั้ง จึงให้ปรับข้อความให้กลาง ๆ (ไม่ฟันธงว่าออฟไลน์) เช่น "ได้รับข้อมูลเพียง X% ของช่วง 7 วัน" (+ test)
4. `frontend/src/dashboard/WeekCard.jsx:39` — เมื่อ 0 เหตุการณ์ยังแสดง "ปิดครบแล้ว" ใต้ "0 ครั้ง" (อ่านแปลก) — แสดงบรรทัดนี้เฉพาะเมื่อ `incidentsOpened > 0`
5. `frontend/src/pages/IncidentsPage.jsx:103` — empty state เมื่อมีแค่ `from` บอก "ลองเปลี่ยนตัวกรองเป็น “ทั้งหมด”" แต่ช่วงเวลาไม่มี dropdown "ทั้งหมด" — ให้บอก "ลองล้างตัวกรองช่วงเวลา" เมื่อ `from` เป็นตัวกรองเดียว
6. (เล็ก) การ์ดดึง `/dashboard/week` ทุก 60 วินาทีพร้อม summary (สแกน 7 วัน × เซนเซอร์ทุกครั้ง) — ข้อมูลรายสัปดาห์ไม่ต้องสดขนาดนั้น แยก interval เป็น ~5 นาที

## Opus แก้แล้ว
- ไม่มี (ไม่มีส่วนใดใช้งานไม่ได้ / ไม่พบช่องโหว่ RBAC)

Checks: lint ✓ · npm test ✓ (backend 306, frontend 363, simulator 9) · build frontend ✓ · E2E 17/17 ✓
