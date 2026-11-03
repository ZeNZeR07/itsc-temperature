# Sensor page round (2026-11-04)

User request: replace the calibration page with a sensor page — add + name sensors (name, MAC, centre), view raw data, calibrate at add time or skip and calibrate later. Also: AC must not show its own temperature (only `~` estimates, no %).

## Done
- `GET /api/sensors/:id/raw?hours=1|6|24` (auth, zod, 404 unknown, max 2000 rows, newest first) — `backend/test/http/sensorRaw.test.js`
- `frontend/src/lib/mac.js` — normalize/format/validate MAC (Thai error) — `mac.test.js`
- `/admin/sensors` (`SensorsPage.jsx`): all-centre table (MAC, centre, online, last value, battery, RSSI, calibration status), centre filter, “พบเซนเซอร์ใหม่จาก gateway” box with **เพิ่มเข้าระบบ** (pre-fills MAC), add form → POST; on 409 for a gateway-heard (unassigned) MAC adopts the row with PATCH; duplicate active MAC → Thai error + link; then “สอบเทียบตอนนี้หรือไม่?” (สอบเทียบตอนนี้ / ข้ามไปก่อน / วางบนผัง)
- `/admin/sensors/:id` (`SensorDetailPage.jsx`): tabs ข้อมูลเซนเซอร์ / ข้อมูลดิบ (table + chart raw vs used) / สอบเทียบ (Wizard pre-selected, session history, compare)
- `/calibration` → `/admin/sensors` (`?sensorId=` → detail calibration tab); `/admin/devices` → `/admin/sensors`; menu “สอบเทียบเซนเซอร์” → “เซนเซอร์”; centre page links go to the detail page (+ ข้อมูลดิบ link)
- AC `~` estimate (earlier commits 7ceef9a, 5f924df, 114b4d2, 7822716) + new E2E asserting 3D AC labels contain `~` and no `%`
- E2E `e2e/tests/sensors.spec.js`: add by MAC + skip + detail tabs; `/calibration` redirect
- Docs: user-guide 6.1.1, spec §8

## Review fixes (report: `docs/reviews/2026-11-04-sensors-page.md`)
- F1 migration `005_sensor_registered` + `registered` flag (POST / any admin PATCH = 1): an admin-added sensor without a centre stays in the main list as “ยังไม่ติดตั้ง”; only gateway-heard MACs show under “พบเซนเซอร์ใหม่”
- F2 raw endpoint returns `truncated`; page warns “แสดงเฉพาะ 2,000 แถวล่าสุด”
- F3 changing centre clears x/y (toast says to place again)
- F4 409 on a disabled sensor → “ถูกปิดใช้งานอยู่” + link “ไปเปิดใช้งาน”
- F5 calibration tab blocks start with a Thai notice until the sensor has sent data; no one-item picker on the detail page
- F6 ESLint flat config (`npm run lint`: no-undef, react/jsx-no-undef) added to the CLAUDE.md pre-commit checks
- F7 row keys, F8 re-prefill + focus name, F10 onApplied only on apply, F11 calibrated = `calibrated_at`, F12 maxLength 64 + same-centre duplicate-name hint
- F9 kept: raw readings stay readable by any logged-in user (same as `/readings/history?bucket=raw`); the page itself is admin-only
