VERDICT: NEEDS_FIXES

# Review g8-calibration-flow (Opus) — commits 9585ddb, 1521433

ทั้ง 3 ส่วนทำงานจริงตามที่สั่ง ทดสอบกับสำเนาข้อมูลจริง stf01 แล้ว: รอบ 7 ถูกปิดเพราะ "auto: ว่างเกิน 24 ชม." และรอบ 6 ถูกปิดเพราะเป็นรอบซ้ำ (บันทึก audit ทั้งคู่) · รอบ 2 แสดง "ถูกคืนค่าแล้ว" · staff ดูได้อย่างเดียว ไม่มีปุ่มแก้ไข · API ฝั่งเขียนยังจำกัดเฉพาะ admin

## ขาด
- (ไม่มีส่วนที่ขาดตามงาน) E2E ปลอมเวลาด้วยการเขียน timestamp เก่าลง DB ตรง ๆ ไม่ได้ใช้ fake clock — ยอมรับได้ เพราะ unit test ใช้ clock ปลอมครอบทั้งกรณี 24 ชม. และ 5 นาทีแล้ว

## ต้องแก้
1. backend/src/modules/calibration/routes.js:12 — `pointBody.at` ให้ client กำหนดเวลาของจุดเองได้ → admin ส่ง 5 จุดผ่าน API ภายในนาทีเดียวได้ แค่ใส่ `at` ห่างกันทีละ 5 นาที (ซึ่งเป็นปัญหาเดิมของรอบ 2) — วิธีแก้: ตัด `at` ออกจาก body (ให้เซิร์ฟเวอร์ใช้ `clock.now()`) หรือรับเฉพาะค่าที่ห่างจากเวลาเซิร์ฟเวอร์ไม่เกิน 60 วินาที พร้อม test
2. backend/src/modules/calibration/math.js:15 — เมื่อมีแค่ 1 จุด `spread` = 0 ทำให้ขั้น 3 แสดง "ค่าแกว่งของจุด: ±0.00 °C" แต่ตารางประวัติแสดง "-" — ควรคืน `null` เมื่อ n<2 แบบเดียวกับ sd
3. frontend/src/lib/calibration.js `formatPointsSpan` — ช่วงเวลาที่สั้นกว่า 30 วินาทีแสดงเป็น "5 จุด · 0 นาที" (รอบ 2 ของข้อมูลจริงใช้เวลา 16 วินาที) — ควรแสดง "5 จุด · ไม่ถึง 1 นาที"
4. backend/src/modules/calibration/routes.js:34 — ข้อความจากเซิร์ฟเวอร์ใช้ "บันทึกจุด**ต่อไป**ได้ในอีก" แต่ปุ่มใช้ "บันทึกจุด**ถัดไป**ได้ในอีก" — ให้ใช้คำเดียวกัน
5. service.js `sessionsBySensor` เรียงตาม `id DESC` — ควรเรียงตาม `started_at DESC, id DESC` (ภาพ 10 แสดงรอบ 22:17 อยู่ใต้รอบ 20:07) · `resetsBySession` จับคู่ audit ด้วย sessionId แต่ id ถูกนำกลับมาใช้ซ้ำหลังล้างประวัติ (ข้อมูลจริงมี sessionId 1–3 ซ้ำกันใน audit) — ควรกรองเฉพาะ audit ที่ `at >= started_at` ของรอบนั้น

## UI (ภาพหน้าจอ)
หน้าที่ตรวจแล้ว: /admin/sensors/:id?tab=calibration (admin+staff, 1280/390), /admin/sensors (เปิดเมนู ⋯ ทั้งแถวแรกและแถวสุดท้าย), /admin/rooms/:id, /admin/audit, แท็บข้อมูลเซนเซอร์ · ภาพอยู่ใน G:\ITSC\_runs\shots\g8-calibration-flow และ \review
1. review/r01-cancel-open-dialog + 05-discard-dialog — การกระทำเดียวกันแต่ใช้ชื่อ 3 แบบ: กล่องขั้น 1 ใช้ "ยกเลิกรอบนี้" ขั้น 4 ใช้ "ยกเลิกรอบสอบเทียบ" และ dialog ของขั้น 4 ใช้ "ทิ้งรอบนี้" — ปุ่มยืนยันของทั้งสอง dialog ควรเป็น "ยกเลิกรอบนี้"
2. 04-countdown-admin-phone / review/r02 — ขั้น 3 แสดง "ค่าแกว่ง ±0.00 °C" ทั้งที่มีจุดเดียว (ดูข้อ ต้องแก้ 2)
3. 13-audit — ส่วนรายละเอียดของการปิดรอบอัตโนมัติแสดง "sessionId: 19 · sensorId: 3" เป็นตัวเลขดิบ — ควรแสดงชื่อเซนเซอร์ (เป็นรูปแบบเดิมของหน้า audit อยู่แล้ว จึงเป็นงานเล็ก)
ไม่พบ scroll แนวนอน ไม่พบ popup ถูกตัด และการ์ดบนมือถืออ่านง่าย

## Opus แก้แล้ว
- ไม่มี — ไม่พบส่วนที่ใช้งานไม่ได้

Checks: lint ✓ · npm test ✓ (800+1047+96) · build ✓ · E2E 118/118 ✓

## Sonnet แก้แล้ว
- ต้องแก้ 1 (`at` ใน body) → ตัด `at` ออกจาก `pointBody` (strictObject → ส่ง `at` ได้ 400) เซิร์ฟเวอร์ใช้ `clock.now()` เสมอ · เทส HTTP ใหม่ + แก้เทส full-flow ให้เลื่อน fake clock แทน `at` · E2E ตรวจว่า `at` ถูกปฏิเสธ
- ต้องแก้ 2 (`spread` n<2) → `computeCalibration` คืน `spread: null` เมื่อมี < 2 จุด (ขั้น 3 ไม่แสดง "ค่าแกว่ง" แล้ว) · เทส math + เทส frontend จุดเดียว
- ต้องแก้ 3 (`formatPointsSpan`) → ช่วง < 1 นาที แสดง "5 จุด · ไม่ถึง 1 นาที"
- ต้องแก้ 4 (ต่อไป/ถัดไป) → ข้อความ 409 ใช้ "บันทึกจุดถัดไปได้ในอีก …" เหมือนปุ่ม (เทส HTTP + mock ฝั่ง frontend)
- ต้องแก้ 5 → `sessionsBySensor`/`sessions` เรียง `started_at DESC, id DESC` · `resetsBySession` นับ audit `calibration.apply` เฉพาะที่ `at >= started_at` ของรอบนั้น (กัน id ซ้ำหลังล้างประวัติ) · เทสทั้งสองข้อ (เทสเดิมต้องตั้ง `audit.at` ให้อยู่บน fake clock)
- UI 1 (ชื่อปุ่มยกเลิก) → ขั้น 4 ปุ่ม/หัวข้อ dialog/ปุ่มยืนยัน/ข้อความช่วย ใช้ "ยกเลิกรอบนี้" ทั้งหมด (เลิกใช้ "ยกเลิกรอบสอบเทียบ", "ทิ้งรอบนี้") · แก้เทส frontend + E2E + shots
- UI 2 (±0.00 จุดเดียว) → เหมือนต้องแก้ 2
- UI 3 (audit แสดง id ดิบ) → backend `audit.list` เติม `sensor_name` (ชื่อ หรือ MAC) ให้แถวที่มี `detail.sensorId` · หน้า audit แสดง "รอบสอบเทียบ: #19 · เซนเซอร์: เซนเซอร์ 3" (ไม่มีชื่อ → "เซนเซอร์: #2") · audit ของ `calibration.point` และ `calibration.discard` (มือ) บันทึก `sensorId` เพิ่ม เพื่อให้ขึ้นชื่อเซนเซอร์เหมือนกัน · เทส backend + `auditDetail.test.js` + E2E

Checks: lint ✓ · npm test ✓ (806+1048+96) · build ✓ · E2E 119/119 ✓ · ภาพหน้าจอใหม่: `G:\ITSC\_runs\shots\g8-calibration-flow` (เปิดดู 04/05/10/13 ทั้ง 1280 และ 390 แล้ว ไม่พบ scroll แนวนอน/popup ถูกตัด)
