VERDICT: NEEDS_FIXES

# Review g5-dates-small-ui (Opus) — commits 25aec9a, e30452a (since cfa6895)

## ขาด
- ไม่มีส่วนที่ขาด: Part 1 (ThaiDatePicker ใช้ที่ history / incidents / audit, ไม่เหลือ `<input type=date>` ในแอป, ช่วงเร็วยังอยู่, มี unit test + E2E) และ Part 2 ครบทั้ง P27 P28 P13 P15 P19 P20 P21

## ต้องแก้
1. backend/src/modules/reports/routes.js:29 — คอลัมน์วันที่ใน CSV เป็น `2570-01-15` (พ.ศ. ในรูปแบบ ISO) → Excel/Sheets แปลงเป็นวันที่ **ค.ศ. 2570** (บนเครื่องที่ตั้งภาษาไทยจะแสดงเป็น 3113) เรียงตามวันและคำนวณผิด — แก้: ใช้ `15/01/2570` แบบข้อความ (ใส่ `'` นำหน้า หรือ quote ให้ spreadsheet ไม่แปลง) หรือใช้ ค.ศ. ISO `2027-01-15` แล้วให้ spreadsheet แสดงตาม locale; เพิ่ม test ให้ตรงกับรูปแบบที่เลือก
2. backend/src/modules/reports/routes.js:134 (และ PDF :99) — ชื่อไฟล์ยังเป็น `readings-1762880000000-1762966399999.csv` (ตัวเลข ms) — แก้: ใช้วันที่อ่านได้ เช่น `ประวัติ-<ศูนย์>-2569-11-11_2569-11-12.csv` (มี filename* UTF-8 แล้ว ฝั่ง frontend อ่านได้แล้วใน lib/download.js)
3. frontend/src/pages/admin/RulesPage.jsx:272 — `<summary>` แสดงลูกศรซ้ำสองตัว “▶ ขั้นสูง ▸” (marker ของเบราว์เซอร์ + ตัวที่ใส่เอง) — แก้: ซ่อน marker (`list-none [&::-webkit-details-marker]:hidden`) หรือเอา ▸/▾ ที่ใส่เองออก
4. frontend/src/pages/admin/RulesPage.jsx:121 — สรุปกฎ gateway เมื่อพิมพ์ค่าผิด (เช่น -5) แสดง “ไม่ส่งข้อมูลเกิน - แล้วยัง…” — แก้: ใช้ค่าที่บันทึกล่าสุดในประโยคสรุปเมื่อค่าที่พิมพ์ไม่ถูกต้อง (หรือข้ามท่อนนั้น)
5. RulesPage.jsx:279/370 vs centre/CentreForm.jsx:115, HoursEditor.jsx:193 — รูปแบบปุ่มบันทึกไม่เหมือนกัน: หน้ากฎซ่อนปุ่มจนกว่าจะแก้ แต่หน้าศูนย์แสดงปุ่มรองตลอด — แก้: เลือกแบบเดียวทั้งแอป (แนะนำแบบหน้าศูนย์: ปุ่มอยู่ที่เดิมเสมอ เป็นปุ่มหลักเมื่อมีการแก้ไข หรือแบบหน้ากฎทั้งสองหน้า)

## UI (ภาพหน้าจอ)  G:\ITSC\_runs\shots\g5-dates-small-ui\ (ของ implementer) และ \review\ (ของ Opus)
1. /incidents?from=<ms> (`review/i-from-link-admin-desktop.png`) — ตัวกรองเดียวแสดงสองแบบพร้อมกัน: ช่อง “5 พ.ย. 2569” + บรรทัด “ตั้งแต่ 5/11/2569 10:10” — แก้: ถ้า from ไม่ใช่ต้นวัน ให้ช่องวันที่ว่าง (หรือปัดเป็นต้นวันแล้วซ่อนบรรทัด) ให้เหลือแบบเดียว
2. /admin/rooms ฟอร์มเพิ่มศูนย์ (`p2-rooms-add-form-open-admin-desktop.png`) — “ปิดฟอร์ม” (หัวหน้า) กับ “ยกเลิก” (ท้ายฟอร์ม) ทำอย่างเดียวกัน — แก้: เมื่อฟอร์มเปิด ซ่อนปุ่มหัวหน้า เหลือ “ยกเลิก” ปุ่มเดียว
3. /history ระหว่างส่งออก (`review/h-export-preparing-admin-desktop.png`) — ปุ่มขยายกว้างขึ้นเมื่อเป็น “กำลังเตรียมไฟล์…” ทำให้ปุ่ม PDF ขยับ — แก้: กำหนด min-width ให้ปุ่มส่งออก
- หน้าที่ตรวจ (admin+staff, 1280×800 และ 390×844): history (picker เปิด/คีย์บอร์ด/ช่วงผิด/PDF เกิน 92 วัน/กำลังเตรียมไฟล์/ส่งออกล้มเหลว), incidents (picker ขวาสุดบนมือถือ, ช่วงผิด, ลิงก์จาก dashboard), audit picker, dashboard, เมนูมือถือ (จัดการพับ/เปิด), /admin/rooms + เพิ่มศูนย์, /admin/rooms/1 (แอร์ 7 ตัว, staff อ่านอย่างเดียว), users (13 คน, บัญชีที่ปิด, confirm แถวสุดท้าย), rules (ขั้นสูง, แก้ไข, ค่าผิด, toast), telegram, gateway detail, floorplan 2D ปุ่ม “เลือกไฟล์…”, CSV ที่ดาวน์โหลดจริง — picker ไม่ล้นจอ (page-hscroll=0 ทุกกรณี) ไม่ถูกตัด

## Opus แก้แล้ว
- ไม่มี (ไม่พบส่วนที่ใช้งานไม่ได้ / ช่องโหว่ RBAC: CSV ยังผ่าน requireAuth เดิม, download ใช้ cookie เดิม)

Checks: lint ✅ · npm test ✅ (666 + 935 + 25) · build ✅ · E2E ✅ 102/102

## Sonnet แก้แล้ว
ต้องแก้
1. CSV วันที่ `2570-01-15` → ใช้ ค.ศ. ISO `2027-01-15` (spreadsheet แปลงเป็นวันที่จริงและแสดงตาม locale — เครื่องไทยเห็น พ.ศ.) · test ใน `reports.test.js` ตรงรูปแบบใหม่ (routes.js `bangkokParts`)
2. ชื่อไฟล์ CSV/PDF → `ประวัติ-<ศูนย์>-2569-11-11_2569-11-12.csv` / `สรุป-<ศูนย์>-…pdf` ผ่าน `filename*=UTF-8''` พร้อม `filename=` ASCII สำรอง (`history-<วันที่>.csv`, `summary-<id>-<วันที่>.pdf`); ตัดอักขระต้องห้ามของ Windows · test ฝั่ง backend + `download.test.js` + E2E (`small-ui.spec.js`) ตรวจชื่อที่ดาวน์โหลดจริง
3. `<summary>` “ขั้นสูง” ซ่อน marker ของเบราว์เซอร์ (`list-none [&::-webkit-details-marker]:hidden`) เหลือลูกศรเดียว · test
4. สรุปกฎ gateway เมื่อพิมพ์ค่าผิด → ใช้ค่าที่บันทึกล่าสุดในประโยค (ทั้ง params และ repeat) ไม่แสดง “-” อีก · แก้ test t21 และเพิ่ม assertion
5. ปุ่มบันทึกแบบเดียวทั้งแอป = แบบหน้าศูนย์: อยู่ที่เดิมเสมอ เป็นปุ่มรองเมื่อไม่มีการแก้ไข เป็นปุ่มหลัก + “มีการแก้ไขที่ยังไม่บันทึก” เมื่อแก้ (การ์ดกฎทุกใบ + การ์ดเกณฑ์อุณหภูมิ) · แก้ test (rulesTelegram, readOnly, thresholds) และ E2E (small-ui, flap-protection). หมายเหตุ: `SensorDetailPage` ยังเป็นปุ่ม disabled-จนกว่าจะแก้ (มี tooltip) ไม่ได้แตะ

UI
1. `/incidents?from=<ms>` ที่ไม่ใช่ต้นวัน → ช่องวันที่ว่าง เหลือบรรทัด “ตั้งแต่ … เวลา” อย่างเดียว; ถ้าเป็นต้นวัน (Bangkok) ช่องวันที่แสดงและไม่มีบรรทัดซ้ำ · 2 test
2. `/admin/rooms` เมื่อฟอร์มเพิ่มศูนย์เปิด ซ่อนปุ่ม “ปิดฟอร์ม” เหลือ “ยกเลิก” ปุ่มเดียว · test
3. ปุ่มส่งออกใน /history มี `min-w-[9rem] text-center` (9rem ไม่ล้นการ์ดบนมือถือ 390px) — E2E วัดแล้วว่าความกว้างปุ่มและตำแหน่ง x ของปุ่ม PDF ไม่ขยับตอน “กำลังเตรียมไฟล์…” · test

ภาพหน้าจอ: `G:\ITSC\_runs\shots\g5-dates-small-ui\fix-*.png` (สคริปต์ `e2e/shots/g5-dates-small-ui-fix.spec.js`, admin+staff, 1280×800 / 390×844)

Checks: lint ✅ · npm test ✅ (666 + 940 + 25) · build ✅ · E2E ✅ 102/102
