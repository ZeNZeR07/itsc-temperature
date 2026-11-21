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
