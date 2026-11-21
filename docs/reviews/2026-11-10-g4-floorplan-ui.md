VERDICT: NEEDS_FIXES
# Review g4-floorplan-ui (Opus) — c6edae5..8dcb21c (526a8c9 part 1, 8dcb21c part 2)
B1 works: a sensor at y=0, x=0 or x=W, or an AC at the bottom wall, keeps its label inside the plan and its circle is not cut (checked in the real room 23.88 × 6.31 m). The rules page with repeat count 0, the single date format, and the "ตั้งแต่วันที่" filled from the URL all work. Screenshots: `G:\ITSC\_runs\shots\g4-floorplan-ui\review\` (admin + staff, 1280 + 390).

## ขาด
- Part 2.3 empty states are not one style yet: `pages/admin/centre/SensorSections.jsx:268` "ไม่มี — …", `pages/CalibrationPage.jsx:307` "ไม่มีข้อมูล", `dashboard/WeekCard.jsx:61` "ไม่มี" (AC with most incidents), `pages/IncidentDetailPage.jsx:152` "ไม่มีกราฟ…" → change to "ยังไม่มี…".
- Part 2.2 is done only halfway: the count now shows once, but "ยังไม่ปิด" still appears 3 times (yellow banner "มีเหตุการณ์ยังไม่ปิด" + KPI card + "ยังไม่ปิดบางรายการ" in the 7-day card). When the banner only repeats the KPI (no sensor problem), drop it: `lib/centreStatus.js:18` returns `incidentsBar` → have it return null/ok and let the KPI card say it. Add a test.

## ต้องแก้
1. `floorplan/Plan2D.jsx:265` — the "ยังไม่มีข้อมูล heatmap" text (y = D−0.3, centre) is not an obstacle in layoutLabels, so an AC at the bottom wall covers it (plan2d-walls-admin-1280.png: "ยังไม่มีข…heatmap" under AC-B). Fix: move the text to a free corner or place it through layoutLabels / leave it out where a pin sits. Also change "heatmap" to Thai ("แผนที่ความร้อน", the word the rules page already uses).
2. `floorplan/Plan3D.jsx:244-246` — the 3D view only clamps sensors. An AC (label/box) at a wall is not clamped, which differs from 2D. Use clampPin on ceiling ACs the same way (AC_SIZE/2) + test.
3. `index.css:153` — on a phone, when the centre name wraps (part 2.6), the "·" before the time moves to the start of the next line ("· 21 พ.ย. 15:49", incidents-all-admin-390.png). Fix: drop the ::before on the time when it starts a line, or make the centre `basis-full` so the time always starts a new line with no dot.
4. `e2e/tests/sensors-polish.spec.js:84` — flaky: failed once in the full run (menu 12 px from the button, limit 8), passed when run alone. Find the cause (rows change while the menu is open?) and make it stable.

## UI (ภาพหน้าจอ)
Pages checked: ผังห้อง 2D/3D (walls + normal, phone 200%/300%/whole plan, pin panel), dashboard, incidents (active/all/from-link/empty/date picker open), incident detail, history, rules (repeat 0, ขั้นสูง open), audit, centre, sensors, sensor detail + calibration tab, system.
1. plan3d-walls-admin-1280.png — the default 3D "มุมเฉียง" view cuts off both ends of the 23.88 m room: sensor 3 at x=W is outside the view (label cut at the right edge), AC-L at x=0 has no label → fit the default camera to the whole room width.
2. plan2d-walls-whole-staff-390.png — at 100% ("ทั้งผัง") on a phone the labels cover each other and the AC boxes (~24.1 °C on top of a box, "~ ข้อมูลไม่พอ" on top of AC-L) → hide labels when zoom < initialPhoneZoom (pins only), or use the alt text.
3. dashboard-staff-390.png — a long centre name (seeded "…อาคารเรียนรวมชั้น 2 ฝั่งทิศตะวันออก") makes the centre `<select>` (`DashboardPage.jsx:176`) wider than the screen, so the page scrolls sideways (510 px). This was there before → `w-full max-w-full` / `min-w-0`.
4. Dashboard 1280 — the yellow banner and the "เหตุการณ์ที่ยังไม่ปิด" KPI card say the same thing right next to each other (see ขาด).

## Opus แก้แล้ว
— (nothing is broken: lint, unit tests and build pass; only one E2E is flaky, item 4)

Checks: lint ✓ · npm test ✓ (719 + 985 + 89) · build ✓ · E2E 105/106 on the first run (sensors-polish desktop row menu failed, passed when run alone) · second full run 106/106 ✓.

## Sonnet แก้แล้ว
| รายการ | แก้อะไร |
|---|---|
| ขาด 1 — empty states | "ไม่มี — …" → "ยังไม่มีเซนเซอร์ที่ปิดใช้ — …" (SensorSections), CalibrationPage "ยังไม่มีข้อมูลในช่วงนี้", WeekCard "ยังไม่มีเหตุการณ์", IncidentDetail "ยังไม่มีกราฟ…" (+ แก้ test ที่อ้างข้อความเก่า) |
| ขาด 2 — banner ซ้ำ KPI | `centreStatus` คืน `null` เมื่อมีแต่เหตุการณ์ค้าง (ไม่มี banner เหลือง; KPI "เหตุการณ์ที่ยังไม่ปิด" บอกเอง) + test ใน centreStatus.test / DashboardPage.test; e2e dashboard ปรับตาม |
| ต้องแก้ 1 — โน้ต heatmap | ข้อความ "ยังไม่มีข้อมูลแผนที่ความร้อน" เข้า `layoutLabels` เป็นลำดับท้ายสุด: ล่างกลาง → ผนังบน → ไม่แสดงถ้าไม่มีที่ว่าง (การ์ดมีเหตุผลอยู่แล้ว); Legend เปลี่ยน "heatmap:" → "แผนที่ความร้อน:"; test ใหม่ใน Plan2D.test |
| ต้องแก้ 2 — 3D AC ที่ผนัง | `ceilingAcPos` (clampPin ครึ่งกล่อง 0.45) ใช้กับกล่อง + label ของแอร์เพดาน; test ใน Plan3D.test |
| ต้องแก้ 3 — "·" ขึ้นต้นบรรทัด | การ์ดเหตุการณ์มือถือ: ช่อง centre `flex: 1 1 0%` ห่อบรรทัดภายในกล่องตัวเอง, เวลา `nowrap` → "·" อยู่ระหว่าง centre กับเวลาเสมอ (ภาพ incidents-longname-staff-390) |
| ต้องแก้ 4 — e2e flaky | สาเหตุจริง: คลิกเมนูตอนหน้ายังโหลดฟอนต์/ข้อมูล แล้ว reflow ทำให้ popup ปิดเอง (ไม่ใช่บั๊กเมนู; เกิดกับ RowMenu เวอร์ชันเก่าด้วย). แก้: sensor-page-polish รอ networkidle + `document.fonts.ready` ก่อนคลิก; sensors-polish วัดตำแหน่งซ้ำ (`expect.poll`) ; RowMenu ตามปุ่มเมื่อหน้าเลื่อนเอง (rAF) + test. รัน 6 รอบติด + เต็มชุดผ่าน |
| UI 1 — กล้อง 3D | `cameraFor(view, room, aspect)` ถอยกล้องตามแนวเดิมจนมุมห้องทั้ง 8 อยู่ในภาพ (เว้น 10% ให้ label) ใช้ aspect จริงของ canvas; test ทุกมุมมอง × 3 aspect (fail ก่อนแก้) |
| UI 2 — ผังเต็มบนมือถือ | `zoom < openZoom` → แสดงเฉพาะหมุด (ไม่มี label ทับกล่องแอร์) ซูมกลับมาเปิดค่าเริ่มต้นแล้ว label กลับ; test |
| UI 3 — select ศูนย์ล้นจอ | `max-w-full min-w-0` ที่ select (ภาพรวม + ผังห้อง) และ `max-w-full` ที่ actions ของ PageHeader; ตรวจไม่มี scroll แนวนอนด้วยชื่อศูนย์ยาว |
| UI 4 | = ขาด 2 |

Checks: lint ✓ · npm test ✓ (719 + 999 + 89) · build ✓ · E2E 106/106 ✓. ภาพ: `G:\ITSC\_runs\shots\g4-floorplan-ui\` (admin + staff, 1280 + 390, รวมชื่อศูนย์ยาว, เมนู ⋯ แถวแรก/สุดท้าย, date picker, rules repeat 0/2).

## ตรวจซ้ำ (Opus)
ตรวจทุกข้อใน "ขาด / ต้องแก้ / UI" เทียบโค้ด c646bff + ภาพใหม่ `G:\ITSC\_runs\shots\g4-floorplan-ui\recheck\` (admin + staff, 1280 + 390): แก้จริงครบ — โน้ต "ยังไม่มีข้อมูลแผนที่ความร้อน" ไม่ถูกแอร์ผนังล่างทับ, 3D มุมเฉียงเห็นทั้งห้อง 23.88 ม. ทั้ง 2 ปลาย, แอร์เพดานถูก clamp, ผังทั้งผังบนมือถือเหลือเฉพาะหมุด, "·" ไม่ขึ้นต้นบรรทัด (ชื่อศูนย์ยาว), select ศูนย์ไม่ล้นจอ, ไม่มีแถบเหลืองซ้ำ KPI, rules ซ้ำ 0 = "ไม่ส่งซ้ำ", ตัวกรองวันที่จากลิงก์, เมนู ⋯ แถวสุดท้ายไม่ถูกตัด.
Opus แก้เอง 1 ข้อ: การ์ด 7 วัน "เหตุการณ์ที่เกิดขึ้น 1 ครั้ง" อยู่ข้าง "แอร์ที่มีเหตุการณ์มากสุด: ยังไม่มีเหตุการณ์" (ขัดกันเอง เพราะเหตุการณ์เป็นของเซนเซอร์) → "ยังไม่มีเหตุการณ์ของแอร์" + test (`DashboardPage.test.jsx`, fail ก่อนแก้); ภาพหลังแก้ `recheck-after\dashboard-*-1280.png`.
หมายเหตุ (ไม่บล็อก): 3D บนมือถือ 390 ห้องยาวเห็นทั้งห้องแต่เล็ก (canvas สูงเกินห้อง มีที่ว่างบน-ล่าง) — พิจารณาลดความสูง canvas ตามสัดส่วนห้องในงานถัดไป.
Checks: lint ✓ · npm test ✓ (719 + 1000 + 89) · build ✓ · E2E 106/106 ✓ (2 รอบเต็ม).
FINAL: OK
