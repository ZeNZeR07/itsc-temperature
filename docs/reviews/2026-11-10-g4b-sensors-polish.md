VERDICT: NEEDS_FIXES

# Review g4b-sensors-polish (Opus) — fe529a5..3fc1428 (4 commits)
All 4 items are done and work: one helper `typeTitle(type, detail)` (web detail + list + AC panel + Telegram), chart card hidden, phone cards without "-" rows and with value + battery + signal on one line, สอบเทียบ column only when a listed sensor is calibrated (it also follows the centre filter), ⋯ menu right-aligned to its button on the first and last card.

## ขาด
- (none)

## ต้องแก้
1. `frontend/src/pages/IncidentDetailPage.jsx:352` — the chart card is hidden whenever `detail.neverReported`, even after the sensor started reporting. In my run, incident #2 auto-closed at 08:28 on the first reading, which falls inside the 2-hour window, and the page still had no chart. The task says to hide it "when there is no data". Fix: hide it only when the window has no points (let `AroundChart` report empty, or show one short line). Add a test for a closed never-reported incident that has readings.
2. `backend/src/modules/reports/pdf.js:70` (+ `reports/routes.js:47` qInc) — the PDF report's incident table still calls `typeTitle(i.type)`, so it says "เซนเซอร์หยุดส่งข้อมูล" for a never-reported sensor. Fix: select `i.detail`, parse it, call `typeTitle(i.type, detail)`, and add a test.
3. `backend/src/modules/notifier/format.js:77` — the recovered Telegram title "กลับสู่ปกติ: เซนเซอร์ยังไม่เคยส่งข้อมูล" contradicts itself, because the sensor has just sent data. For `neverReported` + `recovered`, use something like "เซนเซอร์เริ่มส่งข้อมูลแล้ว". Update the g4b notifier test.

## UI (ภาพหน้าจอ) — `G:\ITSC\_runs\shots\g4b-sensors-polish\review\` (admin + staff, 1280x800 + 390x844, 17 sensors)
Pages checked: /admin/sensors (no-cal + cal, ⋯ on first/last card, admin + staff), /admin/rooms/:id (same), sensor detail (never-reported), /incidents (open + closed), incident detail (never-reported, open + closed), dashboard, /floorplan.
1. `admin-phone-incident-never-open.png` / `staff-phone-…` — the label "ระยะเวลาที่ยังไม่เคยส่งข้อมูล" wraps to 2 lines. Its value repeats "ยังไม่เคยส่งข้อมูลมาแล้ว 2 ชม. 1 นาที", and the heading says the same thing again, so the phrase appears 3 times on one screen. Use the label "ระยะเวลา" on the detail page.
2. `admin-phone-nocal-sensor-detail-never.png` — the same never-reported sensor shows แบตเตอรี่ "-", สัญญาณ "-" and "ค่าชดเชย (offset) 0.00 °C" on its detail page, while the list hides empty values and shows offset only when calibrated. "0.00 °C" reads as calibrated with a zero offset. Hide the empty battery and signal rows, and show "ยังไม่สอบเทียบ" (or "-") when `calibrated_at` is null.
3. `crop-admin-phone-sensors-top.png` — a never-reported card is still 5 lines (name / MAC / ศูนย์ / สถานะ / buttons). To make it shorter, put the status badge on the name line, right-aligned. This is optional polish under "aim for shorter cards".
- OK: menus on the first/last card stay inside the viewport and are anchored to ⋯ (`*-menu-first/last.png`). Near the bottom of the screen they flip upward as expected. No horizontal scroll. Desktop with calibration shows "offset -0.30 °C" only on the calibrated row.

## Opus แก้แล้ว
- Nothing: no check failed and no broken feature or RBAC hole.

Checks: lint ✔ · test ✔ (663 + 889 + 25) · build ✔ · E2E 96/96 ✔

## Sonnet แก้แล้ว
- ต้องแก้ 1 (กราฟหาย): `AroundChart` ถือการ์ด+หัวข้อเอง ซ่อนการ์ดเฉพาะเมื่อ never-reported และ window ไม่มีจุดข้อมูล; incident ที่ปิดแล้วและมีข้อมูลในช่วง 2 ชม. แสดงกราฟ (เทสใหม่ 2 ข้อใน `incidents.test.jsx`)
- ต้องแก้ 2 (PDF): `reports/routes.js` select `i.detail` แล้ว parse, `pdf.js` เรียก `typeTitle(i.type, i.detail)` (เทส unit + http)
- ต้องแก้ 3 (Telegram recovered): never-reported + recovered ใช้หัวข้อ "เซนเซอร์เริ่มส่งข้อมูลแล้ว"; outage ปกติยังเป็น "กลับสู่ปกติ: เซนเซอร์หยุดส่งข้อมูล" (เทสใน `notifier.test.js`)
- UI 1: ป้าย "ระยะเวลาที่ยังไม่เคยส่งข้อมูล" → "ระยะเวลา" (ไม่ขึ้น 2 บรรทัด ไม่พูดซ้ำ 3 ครั้ง)
- UI 2: หน้ารายละเอียดเซนเซอร์ (admin + staff) ซ่อนแถวแบตเตอรี่/สัญญาณเมื่อไม่มีค่า และแสดง "ยังไม่สอบเทียบ" เมื่อ `calibrated_at` เป็น null (เทส admin/staff ใน `sensorLifecycle.test.jsx`)
- UI 3 (ตัวเลือก): การ์ดมือถือ — ป้ายสถานะอยู่บรรทัดเดียวกับชื่อ ชิดขวา (`index.css`) การ์ด never-reported เหลือ 4 บรรทัด
- ภาพหน้าจอ: `G:\ITSC\_runs\shots\g4b-sensors-polish\fix\` (สคริปต์ `e2e/shots/g4b-sensors-polish.spec.js` เพิ่มหน้า sensor detail และ incident ที่ปิดแล้วพร้อมกราฟ)

Checks: lint ✔ · test ✔ (665 + 893 + 25) · build ✔ · E2E 96/96 ✔

## ตรวจซ้ำ (Opus)
- ต้องแก้ 1–3 แก้จริง: กราฟซ่อนเฉพาะ never-reported ที่ไม่มีจุดข้อมูล (ปิดแล้วมีข้อมูล → กราฟกลับมา), PDF ใช้ `typeTitle(type, detail)`, Telegram recovered = "เซนเซอร์เริ่มส่งข้อมูลแล้ว" — โค้ด + เทสตรวจแล้ว
- UI 1–3 แก้จริง: ป้าย "ระยะเวลา", หน้ารายละเอียดเซนเซอร์ไม่มีแถว "-" และแสดง "ยังไม่สอบเทียบ", ป้ายสถานะอยู่บรรทัดชื่อ (การ์ด never-reported 4 บรรทัด)
- Opus แก้เพิ่ม (`fix(g4b-sensors-polish): final`): การ์ดมือถือแสดงแบตเป็น "88%" เปล่า ๆ ข้างอุณหภูมิ อ่านเหมือนความชื้น → ใส่ "แบต 88%" (ตรงกับการ์ดหน้าภาพรวม) + เทส E2E
- ภาพหน้าจอ `G:\ITSC\_runs\shots\g4b-sensors-polish\recheck\` และ `recheck-after\` (admin/staff/viewer, 1280x800 + 390x844): ⋯ บนการ์ดแรก/สุดท้ายชิดขวาของปุ่ม อยู่ในจอ, ไม่มี scroll แนวนอน, คอลัมน์สอบเทียบมีเฉพาะเมื่อมีตัวที่สอบเทียบ, incident never-reported ไม่มีการ์ดกราฟว่าง
- หมายเหตุ (ไม่ใช่ของงานนี้): `incidents.test.jsx` ถูก normalize CRLF→LF ตาม .gitattributes; การ์ดแอร์บนมือถือของ staff ยาว (6 แถว/ตัว)
- Checks: lint ✔ · test ✔ (665 + 893 + 25) · build ✔ · E2E 96/96 ✔
FINAL: OK
