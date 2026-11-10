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
