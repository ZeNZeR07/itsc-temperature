VERDICT: NEEDS_FIXES

# Review g2-calibration (283729b, a80d9c3) — Opus, 2026-11-21

Backend ใช้งานได้จริง: POST /api/calibration/sensors/:id/reset (admin, zod strict, 404/400/403, audit calibration.reset + previousOffset) · startSession คืน session ที่เปิดค้างแทนการเปิดใหม่ · ingest อ่าน offset จาก DB ทุกครั้ง (ไม่มี cache) → ค่าใหม่หลัง reset เป็น raw ทันที · ไม่แก้ประวัติย้อนหลัง ✓ · หน้าสอบเทียบ: ช่องอ้างอิงใหม่, ค่าดิบตอนนี้ (รีเฟรช 10 วิ), คำเตือนเหลือง >5 °C, preview offset ✓

## ขาด
- เซนเซอร์ที่ "ปิดใช้ชั่วคราว" แต่ยังมี offset ≠ 0 คืนค่าไม่ได้: แท็บสอบเทียบแสดงแค่คำเตือน ไม่มีปุ่ม reset และซ่อนประวัติด้วย (review/r10-disabled-with-offset-*)

## ต้องแก้
1. frontend/src/pages/admin/SensorDetailPage.jsx:256 — sensor disabled → ซ่อนทั้งแท็บ — ให้ซ่อนแค่ "เริ่มสอบเทียบ" แต่ยังแสดง offset ปัจจุบัน + ปุ่มคืนค่าเป็นข้อมูลดิบ + ประวัติ
2. frontend/src/pages/CalibrationPage.jsx:224 — preview "ถ้ากด “นำไปใช้” offset จะเปลี่ยน…" ขึ้นตั้งแต่ 1 จุด ทั้งที่ปุ่มนำไปใช้ยังกดไม่ได้ (r5) — แสดงเมื่อ n ≥ 5 หรือเติม "(ต้องครบ 5 จุดก่อน)"
3. frontend/src/lib/calibration.js:8 — offset บวกแสดง "0.36 °C" ไม่มีเครื่องหมาย + และ OFFSET_EXPLAIN "บวก/ลบ" กำกวม — ใช้ "+0.36 °C" และประโยคเจาะจง เช่น "ระบบจะบวก 0.36 °C ให้ทุกค่าใหม่ของเซนเซอร์" (ลบ → "ลบ 0.40 °C")
4. ชื่อเรียกไม่ตรงกัน (task: same wording ทุกที่): Wizard "offset ปัจจุบัน" · หน้าข้อมูลเซนเซอร์ "ค่าชดเชย (offset)" (SensorDetailPage.jsx:52) · ประวัติ "ค่าชดเชย" ใช้ n2 ไม่ใช่ formatOffset (SensorDetailPage.jsx:270) · รายการเซนเซอร์ "offset X" — เลือกชื่อเดียว ใช้ formatOffset ทุกที่
5. CalibrationPage.jsx:115 — ปุ่มยกเลิกในกล่องยืนยัน reset ชื่อ "กลับไปทำต่อ" แม้ไม่มี session เปิด (14-reset-dialog) — ใช้ "ยกเลิก" เมื่อไม่มี session
6. ประวัติการสอบเทียบหลัง reset ยังโชว์แถวบนสุด "นำไปใช้แล้ว −0.40 °C" ทั้งที่ offset = 0 (15-after-reset) ไม่มีร่องรอยการคืนค่าบนหน้าเซนเซอร์ (staff เห็นแต่หน้านี้) — เพิ่มแถว/ป้าย "คืนค่าเป็นข้อมูลดิบ เมื่อ …" (เช่น อ่านจาก audit calibration.reset ของเซนเซอร์ หรือป้าย "ถูกคืนค่าแล้ว" บนแถว applied ล่าสุดเมื่อ calibrated_at = null)

## UI (ภาพหน้าจอ G:\ITSC\_runs\shots\g2-calibration\ + review\)
ตรวจแล้ว: แท็บสอบเทียบ (ว่าง/เริ่ม/คำเตือน/2 จุด/5 จุด/หลังนำไปใช้/session ค้าง/กล่อง reset ทั้งมีและไม่มี session/หลัง reset), ข้อมูลเซนเซอร์, /admin/sensors (+เมนู ⋯ แถวแรก/แถวสุดท้าย), /admin/rooms/1 (+เมนูแถวสุดท้าย), audit — admin+staff, 1280+390
1. 5-five-points-preview-admin-phone — toast "บันทึกจุดที่ N แล้ว" ซ้อน 4 อันทับตารางจุด — ตัด toast ต่อจุด (ตัวนับ n/5 + แถวใหม่ในตารางพออยู่แล้ว) หรือแทนที่อันเดิม
2. ใช้คำอังกฤษ "session" บน UI ("ยกเลิก session", "มี session ที่เปิดค้างอยู่…", ข้อความใน dialog) — ใช้ "รอบสอบเทียบ"
3. 5-…-phone / 14-reset-dialog-phone — ประวัติมีแถว "ยกเลิก" ยาวเหยียด กลบแถว "นำไปใช้แล้ว" — ซ่อนรอบที่ยกเลิกไว้หลัง "แสดงทั้งหมด" หรือแสดงล่าสุด 5 แถว
4. 8/13-sensors-list-*-phone — มือถือไม่เห็น offset เลย (คอลัมน์ hide-mobile และการ์ดไม่มีบรรทัดสอบเทียบ) — เพิ่มบรรทัดเล็ก "offset +0.36 °C" ในการ์ดเมื่อสอบเทียบแล้ว

## Opus แก้แล้ว
- ไม่มี (ไม่มีส่วนที่พัง/ช่องโหว่ RBAC) · หมายเหตุ: E2E รอบแรก fail 1 อัน sensor-page-polish "centre page sensors … menu" (เมนู ⋯ ปิดเองเพราะ RowMenu ปิดเมื่อ scroll ระหว่างหน้าโหลด — เดิมมีอยู่แล้ว ไม่เกี่ยวกับ g2) รันเดี่ยวผ่าน 8/8, รันเต็มรอบสองผ่าน 106/106 — ควรให้เทสต์รอโหลดเสร็จก่อนคลิก

Checks: lint ✓ · npm test ✓ (699+957+89) · build ✓ · E2E 106/106 ✓ (รอบที่ 2; รอบแรก flaky 1)
