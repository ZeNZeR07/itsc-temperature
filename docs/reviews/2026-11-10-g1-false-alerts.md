VERDICT: NEEDS_FIXES

# Review g1-false-alerts (Opus) — commits a87116e, e4b89f4, 300fa86 (dea6fd7..HEAD)
ทั้ง 4 ส่วนทำงานจริง: ไล่เวลาจาก DB จริง (stf01) แล้ว #41–44, #50–51 (ศูนย์ยังไม่เปิด → hold), #27–29, #38–40 (gateway LWT down → hold), #53–55 (gateway กลับ ~08:44:05 → backAt = floor, เซนเซอร์ส่งอีกครั้ง 08:44:33) จะไม่เปิด · เทส fake clock ครบทุกเคสที่สั่ง · ไม่มี migration · RBAC ฝั่ง /api/notifier ถูก (staff/viewer 403)

## ขาด
1. ข้อ 1.2 offlineSince ของ gateway หลังเปิดศูนย์ = เวลาเปิด + grace_s (08:32) ไม่ใช่ max(last, 08:30) ตามที่สั่ง → ข้อความ "ออฟไลน์มาแล้ว" สั้นไป 2 นาที (เวลาเปิดยังถูก ~08:35)

## ต้องแก้
1. (Opus แก้แล้ว ดูด้านล่าง) engine.js refreshGateways — เกณฑ์ "gateway down" เดิมทำให้เซนเซอร์ตายหลัง gateway ที่ปกติไม่ถูกแจ้งเลย
2. engine.js:209,285 — หลัง gateway กลับมาแล้วเซนเซอร์ยังเงียบ incident เปิดได้ถูกเวลา แต่ offlineSince/trigger_value = เวลา gateway กลับ (เช่น "ออฟไลน์มาแล้ว 3 นาที" ทั้งที่เงียบ 30 นาทีในเวลาเปิดศูนย์) — แก้: floor ของ backAt ใช้แค่เลื่อนเวลาเปิด incident ส่วน offlineSince ใช้ max(lastTs, เวลาเปิดศูนย์) + เทส
3. engine.js:226 — ให้ offlineSince = เวลาเปิดศูนย์ (ดู ขาด 1) แยกจากการหน่วง grace_s + แก้เทส falseOffline "server 08:23, gateway at 08:44" ให้ตรวจ offlineSince = 08:30 พอดี
4. ถ้อยคำไม่ตรงกัน Telegram vs หน้าเหตุการณ์: Telegram "ค่าล่าสุด: 25.8 °C (ตอนเปิด 26.1 °C)" แต่หน้าเว็บ "ค่าที่ทำให้เกิดเหตุ" / "ค่าตอนกลับสู่ปกติ" (IncidentDetailPage.jsx:313) — ใช้ชื่อเดียวกัน (แนะนำ "ค่าตอนกลับสู่ปกติ: 25.8 °C (ตอนเปิด 26.1 °C)" ทั้งสองที่ ผ่าน recoveredValueText ตัวเดียวตามที่สั่ง "one helper")

## UI (ภาพหน้าจอ) — G:\ITSC\_runs\shots\g1-false-alerts (admin+staff × 1280/390, ไม่มี scroll แนวนอน)
ตรวจ: /admin/telegram (เตือน / ไม่เตือน / ส่งทดสอบแล้ว / staff ไม่มีสิทธิ์), /incidents/:id (กลับปกติ + เปิดอยู่), /incidents, /, /admin/system, /admin/rules
1. telegram-test-sent-warning-admin-*.png (TelegramPage.jsx:145) — คำเตือน "แต่ลิงก์…เปิดจากมือถือไม่ได้" อยู่ในกล่องสำเร็จสีเขียว สีกลืนกัน ดูเหมือนข้อความปกติ — แยกเป็นบรรทัด/กล่องสีเหลืองใต้กล่องสำเร็จ
2. telegram-warning-*.png (TelegramPage.jsx:112) — "ดูวิธีทำที่ docs/run-guide.md หัวข้อ 8" เป็นแค่ชื่อไฟล์ (ผู้ใช้หน้าเว็บเปิดไม่ได้) — ใส่ขั้นตอนสั้น 1 บรรทัดแทน หรือบอกว่าอยู่ในโฟลเดอร์โปรแกรมบนเครื่อง server
3. incident-recovered-*.png — ค่า "26.1 °C" กับ "25.8 °C" อยู่คนละแถว (ช่องแรกสุดของแถว 2) อ่านไม่ต่อกัน — วางคู่กัน/รวมเป็นช่องเดียวตาม ต้องแก้ 4

## Opus แก้แล้ว
- f125153 fix(g1-false-alerts): เดิม gateway ถูกนับว่า "down" เมื่อเงียบ > gateway after_s − 60 s → ตั้ง gateway after_s = 90 (zod รับได้) gateway ที่ส่งทุก ~60 s กลายเป็น "down" แทบทุกนาที → **เซนเซอร์ตายหลัง gateway ปกติไม่ถูกแจ้งเลย** (ยืนยันด้วยเทส: sensor=0 gw=0) และถ้า gateway after_s 600 > sensor 180 gateway หลุดยังเปิดทีละเซนเซอร์ · ตอนนี้ = min(gateway, sensor after_s) − 60 s แต่ไม่ต่ำกว่า 90 s (ค่า default 180/180 → 120 s เท่าเดิม) + 2 เทสใน falseOffline.test.js · ไม่มี migration

Checks (หลัง f125153): lint ✓ · npm test ✓ (691 + 948 + 89) · build ✓ · e2e 105/105 ✓ (2 จาก 4 รอบเต็มมี flaky เดิม `sensor-page-polish.spec.js:26` mobile เมนูปิดเองก่อนตรวจ — ผ่านเดี่ยว, บันทึกไว้แล้วใน review sim-control; npm test รอบแรก 2 เทส timeout 5 s ใต้โหลด ผ่านเดี่ยวและรอบเต็มถัดไป)
