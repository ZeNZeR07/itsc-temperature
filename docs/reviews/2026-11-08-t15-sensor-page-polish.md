VERDICT: NEEDS_FIXES

Review of d8c7496 (t15-sensor-page-polish) by Opus, 2026-11-08. Items 1–8 are mostly done: name is the link, there is 1 button per row on the list, 1 button + ⋯ on the centre page, delete only in the "โซนอันตราย" zone, signal/battery labels come from `lib/sensorHealth.js` with tests, mobile cards work, and every MAC goes through formatMac.

## ขาด
1. The task says the placeholder must never be a real MAC. `docs/user-guide.md:87` still uses sensor 1's real MAC (`a4:c1:38:41:67:e1`) as the example. Change it to `A4:C1:38:XX:XX:XX`.
2. The detail page (SensorDetailPage, info tab) does not show the latest battery/signal. A low-battery sensor shows no "แบตต่ำ" on its own page (shot `admin-mobile-detail-lowbatt.png`). Add the battery level (BatteryLabel) and the latest reading's signal (SignalLabel) to the info box.

## ต้องแก้
1. `SensorLifecycle.jsx:135`: on the detail page of a sensor that has no centre (a discovered or ignored sensor), the section text is DISABLE_HELP ("ยังอยู่ที่เดิมบนผัง (สีเทา)"), which is wrong because it is not on any plan. The dialog already uses IGNORE_HELP. Use the same `heard` condition here.
2. `SensorLifecycle.jsx:96` plus the toast/aria-label: for a discovered sensor the title is `“MI_B”` (the gateway label), but the row shows only the MAC. Use `formatMac(mac)` when the sensor is unassigned with no centre (same rule as MacLink).
3. `SensorsPage.jsx:193`: the "พบเซนเซอร์ใหม่" text gives action instructions ("กด เพิ่มเข้าระบบ … ปิดใช้ชั่วคราว") to staff/viewer, who have no buttons (shot `staff-mobile-sensors-list.png`). Show it only when `canEdit`, as CentrePage already does.
4. `centre/SensorSections.jsx:290` + `Connection`: an ignored (disabled) sensor shows "ไม่มีข้อมูล" twice, once as text and once as a badge (shot `admin-desktop-centre.png`, section "เซนเซอร์ที่ปิดใช้"). Show one badge, "ปิดใช้ชั่วคราว", and `-` for the temperature.
5. `SensorDetailPage.jsx:39,121`: "สถานะ" shows `ใช้งาน`, but the list and centre page show `ออนไลน์/ออฟไลน์` (SensorStatus). Use SensorStatus here too, or label the field "สถานะการใช้งาน".
6. Commit hygiene: the commit flipped line endings in many files (errors.js, RoomsPage.jsx, user-guide.md and readOnly.test.jsx went CRLF→LF; index.css went LF→CRLF). The diff shows 1557/1279 lines changed, but only 610/332 are real. Do not do this again. Consider adding `.gitattributes` (`* text=auto eol=lf`) in a separate commit.

## UI (ภาพหน้าจอ) — `G:\ITSC\_runs\shots\t15-sensor-page-polish\{admin,staff}-{desktop,mobile}-*.png`
Pages checked: /admin/sensors, /admin/rooms/1 (+ ⋯ menu, disable dialog), sensor detail (placed / low-battery with long name / discovered), delete dialog, /floorplan, dashboard, /admin/audit.
1. `admin-mobile-centre.png` (crop `crop-admin-mobile-centre-sensors.png`): on the mobile card, "ยังไม่วางบนผัง" is squeezed to the right of the name and wraps onto 2 lines. Put it on its own line under the name (flex-col on the first cell in `.sensor-cards`).
2. `admin-desktop-centre.png`: the "วางบนผัง" primary button shows even on sensors that are already placed. Change the label to "ย้ายบนผัง" or "ดูบนผัง" when x/y already exist, or keep it but make it clear this is a move.
3. Naming of heard-only sensors: /admin/sensors shows the name `MI_C`, while the centre page shows only the MAC for the same sensor (`admin-desktop-sensors-list.png` vs `admin-desktop-centre.png`). Pick one style, e.g. MAC as the title plus the gateway label in grey.
4. Things that are fine: the menu does not clip, header spacing is OK, long names are truncated with a title tooltip, "แบตต่ำ" and the signal colour show on the list, centre page and dashboard, MAC is formatted everywhere, and there is no horizontal scroll at 390 px.

## Opus แก้แล้ว
None needed: nothing was broken and there is no RBAC hole (staff see no action buttons, and the API is admin-only).

Checks: lint ✓ · npm test ✓ (477 + 591 + 15) · build -w frontend ✓ · Playwright 45/45 ✓

## Sonnet แก้แล้ว
Commit `c528a09`.

ขาด
1. user-guide.md:87 -> ตัวอย่าง MAC เป็น `A4:C1:38:XX:XX:XX` (และบอกว่าปุ่มเป็น **ย้ายบนผัง** เมื่อวางแล้ว)
2. หน้ารายละเอียด -> เพิ่ม "แบตเตอรี่" (BatteryLabel, มี "แบตต่ำ") และ "สัญญาณ" (SignalLabel) ในกล่องข้อมูลทั้งแบบแก้ไขและแบบอ่านอย่างเดียว ดึงจาก `/api/readings/latest`

ต้องแก้
1. SensorLifecycle section -> sensor ที่ไม่มีศูนย์ใช้ IGNORE_HELP (ปิดใช้อยู่ + ไม่มีศูนย์ใช้ ENABLE_LOOSE_HELP ใหม่) ไม่พูดว่า "ยังอยู่บนผัง"
2. ชื่อใน title/toast/aria-label -> `sensorTitle()` ใน lib/mac.js: ไม่มีศูนย์และมีแค่ชื่อจาก gateway (`MI_…`) = ใช้ `formatMac(mac)` (มีเทส)
3. SensorsPage "พบเซนเซอร์ใหม่" -> ข้อความแนะนำแสดงเฉพาะ `canEdit` (เทส readOnly เพิ่ม)
4. SensorSections ปิดใช้ -> `Connection` แสดงป้าย "ปิดใช้ชั่วคราว" ป้ายเดียว อุณหภูมิเป็น `-` (และไม่มีค่า = `-` แทน "ไม่มีข้อมูล" ซ้ำป้าย)
5. สถานะในหน้ารายละเอียด -> ใช้ `SensorStatus` (ออนไลน์/ออฟไลน์) เหมือนรายการ
6. Line endings -> คืนค่าเดิมของ errors.js, CentrePage.jsx, RoomsPage.jsx, user-guide.md (CRLF) และ index.css, SensorLifecycle.jsx, readOnly.test.jsx (LF) ใน commit นี้ (diff ของ commit นี้ใหญ่เพราะคืนค่า; เทียบกับ 7adc981 สะอาด) ไม่ได้เพิ่ม `.gitattributes` เพราะมีไฟล์ CRLF ค้างอยู่ 15 ไฟล์ — ควรแยกงาน normalize ทั้งหมด

UI
1. การ์ดมือถือ "ยังไม่วางบนผัง" -> ชื่อ + ป้ายอยู่ใน flex-col (บรรทัดของตัวเอง)
2. ปุ่มผัง -> "ย้ายบนผัง" เมื่อมี x/y แล้ว, "วางบนผัง" เมื่อยังไม่วาง (เทส + E2E)
3. ชื่อของ heard-only -> คอมโพเนนต์เดียว `SensorNameLink`: MAC เป็นลิงก์หลัก + ชื่อ gateway สีเทา ใช้เหมือนกันทั้ง /admin/sensors, หน้าศูนย์ (พบเซนเซอร์ใหม่/ปิดใช้), กล่อง "พบเซนเซอร์ใหม่"

ตรวจแล้ว: lint ✓ · npm test ✓ (477 + 599 + 15) · build -w frontend ✓ · Playwright 45/45 ✓ · ภาพหน้าจอ `G:\ITSC\_runs\shots\t15-sensor-page-polish\fix-*.png` (admin/staff × 1280/390: รายการ, หน้าศูนย์ + เมนู ⋯, รายละเอียด, ผังห้อง, dashboard, audit) ดูแล้ว
ยังไม่ได้ตรวจด้วยภาพ: เซนเซอร์แบบ heard-only/ปิดใช้ (seed ของ E2E ไม่มี) — ครอบคลุมด้วย unit test เท่านั้น

## ตรวจซ้ำ (Opus)
- ตรวจครบทุกข้อในรายงาน: ขาด 1–2, ต้องแก้ 1–6, UI 1–3 แก้จริงใน c528a09 (diff ที่ ignore EOL สะอาด เหลือเฉพาะการแก้จริง)
- ภาพใหม่ `re-*` / `final-*` (admin/staff × 1280/390): รายการ, หน้าศูนย์ + เมนู ⋯, รายละเอียด (วางแล้ว / heard-only MI_C / ปิดใช้ไม่มีศูนย์ / แบตต่ำชื่อยาว), ผังห้อง, dashboard, audit — ครั้งนี้มี heard-only/ปิดใช้จริง (ส่ง MQTT เข้า E2E broker)
- Opus แก้ (fix: final): การ์ดมือถือหน้าศูนย์ ชื่อยาวล้นการ์ด หน้าเลื่อนข้าง 54 px (ภาพ 401 px) → `min-w-0` ที่ wrapper ชื่อ + E2E 390px ชื่อยาวไม่มี scroll ข้าง
- Opus แก้: หัวหน้ารายละเอียดของ heard-only ยังเป็น "MI_C" ขณะรายการแสดง MAC → หัวเป็น `sensorTitle()` + บรรทัดรอง "ป้ายจาก gateway MI_C" (unit test)
- เหลือเล็กน้อย (ไม่บล็อก): รายการ /admin/sensors ใช้ "เพิ่มเข้าระบบ" (ไม่มีศูนย์ให้เลือก) ต่างจาก "เพิ่มเข้าศูนย์นี้"; เมนู ⋯ admin "Calibration" vs staff "ประวัติสอบเทียบ"
- Checks: lint ✓ · npm test ✓ (477 + 600 + 15) · build ✓ · Playwright 46/46 ✓ · ภาพ 390 px ทุกภาพกว้าง 390 (ไม่มี scroll ข้าง)
FINAL: OK
