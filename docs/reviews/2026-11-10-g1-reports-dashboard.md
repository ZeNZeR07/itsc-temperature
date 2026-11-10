VERDICT: NEEDS_FIXES

# Review g1-reports-dashboard (10966bc..3065a8f, Opus)
ภาพ: `G:\ITSC\_runs\shots\g1-reports-dashboard\` (+ `review\`), PDF เรนเดอร์เป็น `review\report-page1.png`

## ขาด
1. ค่าตั้ง `coverage_min_pct` ถูกอ่าน (`readings/repo.js:119,156`, `reports/routes.js:86`) แต่ไม่มี migration seed / endpoint / ช่องในหน้าตั้งค่า → "ตั้งค่าได้" ยังไม่จริง — เพิ่ม migration (50) + ช่องในหน้าเกณฑ์ (admin, zod 0–100, audit) + test

## ต้องแก้
1. `frontend/src/lib/centreStatus.js:289` + `DashboardPage.jsx:231` — แถบสถานะดูแค่เซนเซอร์: ขึ้นเขียว "ศูนย์ปกติ" ข้าง KPI แดง "เหตุการณ์ที่ยังไม่ปิด 1/3" — ส่ง `summary.openIncidents` เข้าไป; ถ้า > 0 ห้ามขึ้น "ศูนย์ปกติ" (เช่น โทนเหลือง "เหตุการณ์ยังไม่ปิด 3 รายการ" + ลิงก์) + test
2. `shared/incidentText.js:52`, `lib/incidents.js:52` — เหตุการณ์ออฟไลน์ที่ปิดแล้ว/กลับออนไลน์แล้วขึ้น "ออฟไลน์มาแล้ว 5 นาที" (อ่านว่ายังออฟไลน์อยู่) — ใช้ helper เดียว 2 รูป: ยังออฟไลน์ → "ออฟไลน์มาแล้ว X", จบแล้ว → "ออฟไลน์นาน X" (Telegram `notifier/format.js:93` ใช้ helper เดียวกัน) + แก้ test
3. `shared/coverage.js:69` — ปัด 0.3% เป็น "ครบ 0%" ทั้งที่มีข้อมูล (PDF ทุกแถว "ข้อมูลไม่พอ (ครบ 0%)" + "ในเกณฑ์ 100.0%") — มีข้อมูลแต่ < 1% ให้แสดง "<1%" + test
4. `reports/pdf.js:228` — แถวเดียวพิมพ์ความครบถ้วนซ้ำ 2 ช่อง ("ข้อมูลไม่พอ (ครบ 0%)" แล้วคอลัมน์ถัดไป "0%") — ใน PDF ช่อง % ในเกณฑ์ให้เป็น "ข้อมูลไม่พอ" + ตัวเลขเล็ก เพราะมีคอลัมน์ความครบถ้วนแล้ว
5. `AuditPage.jsx:75` — dropdown ยังมีโค้ดอังกฤษ "ลบ gateway (devices.gateway.delete)" / "(devices.gateway.retire)" — ให้ label ไทยไม่ซ้ำกันแทน (เช่น บอกต่างว่าลบถาวร/เลิกใช้เก็บประวัติ) แล้วเอาโค้ดไว้ใน title
6. `AuditPage.jsx` ทั้งไฟล์ถูกแปลง CRLF→LF (diff 513 บรรทัดสำหรับแก้ 6 บรรทัด) — คืน line ending เดิม ให้ diff อ่านได้

## UI (ภาพหน้าจอ)
ตรวจแล้ว: / (live, mixed, alloffline, lowcoverage, ตารางเปิด, ชื่อยาว+ชื่อแอร์) ×admin/staff/viewer ×1280/390, เมนูมือถือ, /incidents, /incidents/:id, /history, /admin/rules, /admin/audit (+options, hover), PDF
1. `staff-desktop-dashboard-lowcoverage.png`, `review/staff-desktop-dash-acnames-openinc.png` — เขียว "ศูนย์ปกติ" ชนกับแดง "เหตุการณ์ที่ยังไม่ปิด" (ต้องแก้ 1)
2. `staff-desktop-dashboard-lowcoverage.png` (24 ชม. + 7 วัน) — "ข้อมูลไม่พอ (ครบ 8%)" แล้วบรรทัดล่าง "ความครบถ้วนของข้อมูล 8%" ตัวเลขเดียวกันซ้ำ — ต่ำกว่าเกณฑ์แสดงความครบถ้วนครั้งเดียว (บรรทัดหลัก) ส่วนบรรทัดเล็กเหลือ "ในเกณฑ์ 100.0%"
3. `staff-desktop-dashboard-mixed.png` การ์ด 7 วันตอนไม่มีข้อมูล — "ไม่มีข้อมูล" + "ความครบถ้วนของข้อมูล 0%" + "ข้อมูลไม่ครบ — ยังไม่มีข้อมูลใน 7 วันล่าสุด" พูดเรื่องเดียว 3 บรรทัด (`WeekCard.jsx:25-42`) — เหลือบรรทัดเดียว
4. `review/report-page1.png` — ดูต้องแก้ 3–4
ผ่าน: ป้ายบทบาท + ตัดวงเล็บชื่อ (desktop/มือถือ), ข้อความแจ้งช่างเฉพาะ staff/admin (viewer = "ดูรายละเอียดได้ที่"), ตารางค่าล่าสุดพับได้, ชื่อแอร์ "ชื่อ (AC-2)", PDF ประเภท/สถานะไทย, ระยะเวลา "6 วัน 8 ชม."

## Opus แก้แล้ว
ไม่มี — ไม่มีส่วนที่พังหรือรู RBAC

Checks: lint ✔ · npm test ✔ (615 + 791 + 25) · build ✔ · e2e 83/83 ✔

## Sonnet แก้แล้ว
ภาพหลังแก้: `G:\ITSC\_runs\shots\g1-reports-dashboardix\` (dashboard-okopen / okclear / lowcoverage / tinycoverage / nodata, rules-thresholds-card, audit-options.txt, report-text.txt) ×admin/staff/viewer ×1280/390

ขาด
1. `coverage_min_pct` ตั้งค่าไม่ได้ → `backend/migrations/019_coverage_min_pct.sql` (seed 50), `PUT /api/settings/thresholds` รับ `coverage_min_pct` (zod 0–100, ไม่ส่ง = คงค่าเดิม, เปลี่ยนค่าเดียวก็ audit), `GET /public` คืนค่านี้ + ช่อง "ข้อมูลขั้นต่ำก่อนแสดง % ในเกณฑ์ (%)" ในการ์ดเกณฑ์หน้ากฎแจ้งเตือน (admin แก้, staff ดูได้อย่างเดียว) + test backend (seed/RBAC/audit/ขอบเขต 0 และ 100/ค่าผิด 400) และ frontend (ส่งค่า, validate 0–100)

ต้องแก้
1. แถบสถานะไม่ดู incident → `centreStatus(sensors, now, openIncidents)`: เซนเซอร์ปกติแต่ incident > 0 = โทนเหลือง "เหตุการณ์ยังไม่ปิด N รายการ" + ลิงก์ (ไม่ขึ้น "ศูนย์ปกติ"); ยังโหลดจำนวนไม่เสร็จ = ไม่โชว์แถบ (กันเขียวแว้บ); มีเซนเซอร์ผิดปกติอยู่แล้วคงข้อความเดิม + test (unit, DashboardPage, e2e)
2. "ออฟไลน์มาแล้ว" กับเหตุการณ์ที่จบแล้ว → `offlineForText(sec, { ended })`: ยังออฟไลน์ "ออฟไลน์มาแล้ว X" / จบแล้ว (ปิดแล้ว หรือมี `detail.onlineAt`) "ออฟไลน์นาน X"; หน้าเหตุการณ์ใช้ `isOfflineEnded`, Telegram `format.js` ใช้ helper เดียวกัน (recovered = "ออฟไลน์นาน X") + แก้ test ที่เกี่ยวข้อง
3. ปัด 0.3% เป็น 0% → `coveragePctText`: มีข้อมูลแต่ < 1% = "<1%" ทุกที่ (การ์ด, พาย, PDF); `reports/routes.js` เก็บ coverage 2 ทศนิยม (เดิมปัด 1 ตำแหน่ง ทำให้ 3 นาทีใน 30 วัน = 0.0) + test (shared, PDF, HTTP, dashboard)
4. PDF พิมพ์ความครบถ้วนซ้ำ → ช่อง "% ในเกณฑ์" เหลือ "ข้อมูลไม่พอ" + "ในเกณฑ์ X%" ตัวเล็ก (ความครบถ้วนอยู่ในคอลัมน์ถัดไปครั้งเดียว) + test
5. dropdown audit มีโค้ดอังกฤษ → `devices.gateway.retire` = "ลบ gateway (รายการเก่า)" ไม่ซ้ำกับ "ลบ gateway"; option ไม่ต่อโค้ดท้ายอีก โค้ดอยู่ใน `title` + test ว่าไม่มี label ซ้ำ/ไม่มีโค้ดในข้อความ (e2e shot ตรวจซ้ำ)
6. `AuditPage.jsx` CRLF→LF → คืน CRLF (diff จากก่อน g1 เหลือ 11 บรรทัด; diff เทียบ HEAD ก่อนหน้าดูใหญ่เพราะ HEAD เป็น LF) — `notifier/format.js` ที่ sed ทำ CR หายก็คืน CRLF แล้ว

UI (ภาพหน้าจอ)
1. เขียว "ศูนย์ปกติ" ชนแดง "เหตุการณ์ที่ยังไม่ปิด" → แก้ตามต้องแก้ 1 (`*-dashboard-okopen.png` เหลือง, `*-okclear.png` เขียว)
2. "ครบ 8%" ซ้ำสองบรรทัด → ต่ำกว่าเกณฑ์แสดงความครบถ้วนครั้งเดียวในบรรทัดหลัก บรรทัดเล็กเหลือ "ในเกณฑ์ 100.0%" (การ์ด 7 วัน + พาย 24 ชม.)
3. การ์ด 7 วันไม่มีข้อมูล 3 บรรทัด → บรรทัดเดียว "ไม่มีข้อมูล" + "ยังไม่มีข้อมูลใน 7 วันล่าสุด" (`*-dashboard-nodata.png`)
4. PDF → ดูต้องแก้ 3–4 (`report-text.txt`: "ข้อมูลไม่พอ | ในเกณฑ์ 100.0% | <1%")

Checks: lint ✔ · npm test ✔ (621 + 797 + 25) · build ✔ · e2e 83/83 ✔

## ตรวจซ้ำ (Opus)
- ขาด 1 + ต้องแก้ 1–6 + UI 1–4 ตรวจจริงแล้วผ่าน: migration 019/ช่องตั้งค่า (ค่าผิด 150 ขึ้น error, บันทึก 40 ได้ toast + audit), แถบเหลือง "เหตุการณ์ยังไม่ปิด N รายการ", "ออฟไลน์มาแล้ว 6 วัน 8 ชม." / "ออฟไลน์นาน 7 นาที" (รายการ+รายละเอียด, แจ้งช่างแล้วแต่กลับออนไลน์ = "นาน"), "ครบ <1%", PDF "ข้อมูลไม่พอ | ในเกณฑ์ 100.0% | <1%", dropdown audit ไทยไม่ซ้ำ, CRLF คืนแล้ว
- Opus แก้เพิ่ม (`fix(g1-reports-dashboard): final`): การ์ด 7 วันไม่มีข้อมูลยังพูดซ้ำ 2 บรรทัด → เหลือ "ไม่มีข้อมูล" บรรทัดเดียว (`WeekCard.jsx`)
- Opus แก้เพิ่ม: แถว audit "แก้ไขเกณฑ์อุณหภูมิ" แสดง JSON ดิบ `from: {"temp_min":18,…,"coverage_min_pct":50}` → "เดิม: 18–26 °C, ข้อมูลขั้นต่ำ 50% · ใหม่: …" (`AuditPage.jsx formatDetail`) + มือถือ `break-all` ตัด "1|8" → `overflow-wrap:anywhere`
- test: `auditDetail.test.js` (+1), `DashboardPage.test.jsx` (การ์ด 7 วันไม่มี note ซ้ำ); shot spec ใหม่ `e2e/shots/g1-recheck.spec.js` (ออฟไลน์จบ/ยังออฟไลน์, ชื่อแอร์, ช่องตั้งค่า error/บันทึก, แถว audit)
- ภาพหลังแก้: `G:\ITSC\_runs\shots\g1-reports-dashboard\final\` (98 ไฟล์, admin/staff/viewer ×1280/390) — เปิดดูแล้ว
- Checks: lint ✔ · npm test ✔ (621 + 798 + 25) · build ✔ · e2e 83/83 ✔
- ไม่ได้ตรวจ: ข้อความ Telegram จริง (ตรวจแค่ unit test), CSV มีแค่ค่าอ่าน ts/sensor/avg/min/max ไม่มีประเภท/สถานะเหตุการณ์ จึงไม่เกี่ยว (`reports/routes.js:18-23`)
FINAL: OK
