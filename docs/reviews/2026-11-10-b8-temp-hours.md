VERDICT: NEEDS_FIXES

# Review b8-temp-hours (Opus) — 2029aee..8fc0f37

Backend logic is correct: `hoursGate(tsMin)` → `closed` → evaluator resets counters / opens nothing; an incident that is already open still clears on in-range minutes; `tickReminders` skips `temp_out_of_range` while closed; no hours = 24 h. No migration and no new dependencies. Checked against the real DB copy (stf01): all 12 temp incidents on 19–20/11 opened between 11:51 and 16:52 (room 1 is open 08:30–23:00, consecutive_min=3), so all of them still open. Sensor 7 (#30, #31, #34) is unassigned now, so its room at that time cannot be checked.

## ขาด
- No test for the reminder of a centre **without** opening hours at night (in `closedNow`, `hours.length === 0` → reminder still sent). `tempHours.test.js` only tests the engine for this case, not the reminder.

## ต้องแก้
1. `frontend/src/pages/admin/RulesPage.jsx:116` — the text is a suffix "(ตรวจเฉพาะในเวลาเปิดศูนย์)", but the AC rule on the same page uses the prefix "ในเวลาเปิดศูนย์ แจ้งเมื่อ…" (inconsistent). It also doesn't say that a centre without opening hours is checked 24 h. Fix: use the same style as ac_zone_hotter → "ในเวลาเปิดศูนย์ แจ้งเมื่ออุณหภูมิ…" + a short line/hint "ศูนย์ที่ไม่ตั้งเวลาเปิด-ปิด ตรวจตลอด 24 ชม." (task item 4 asks for a short line under the rule).
2. `frontend/src/pages/admin/centre/HoursEditor.jsx:135` (HoursNote, centre page) — lists the rules that use opening hours but leaves out "อุณหภูมินอกเกณฑ์", so admins on the centre page don't learn that the opening hours now control the temperature alert. Fix: add "กฎ “อุณหภูมินอกเกณฑ์” ตรวจเฉพาะช่วงเปิดทำการ" (keep it short; the sentence is already long, so consider splitting it into a short bullet list).
3. `backend/test/modules/rules/tempHours.test.js` — add the reminder test for a room without hours (see ขาด).

## UI (ภาพหน้าจอ) — `G:\ITSC\_runs\shots\b8-temp-hours\` + `review\`
Checked: /admin/rules (full page + temp card, resting + while typing), /admin/rooms/1 (hours section), /incidents, /incidents/:id (seeded temp incident) — admin + staff, 1280 + 390. No page scrolls sideways.
1. `review/rules-tempcard-staff-phone.png`, `rules-edited-admin-phone.png` — at 390 the parenthesis breaks mid-phrase "(ตรวจเฉพาะใน / เวลาเปิดศูนย์)", which reads badly → fixed by ต้องแก้ 1 (prefix or its own line).
2. `review/centre-hours-admin-desktop.png` — the note under the hours table doesn't mention the temperature rule → ต้องแก้ 2.
3. `review/incident-*.png` — the temp incident page shows nothing different (fine). Nothing to fix there.

## Opus แก้แล้ว
- `77a881f` fix(b8-temp-hours): `e2e/shots/b8-temp-hours.spec.js` failed `npm run lint` (`document`/`window` no-undef) → switched to `globalThis.*`. The implementer committed it without lint passing.

Checks: lint ✅ (after 77a881f) · npm test ✅ 787 + 1029 + 96 · build ✅ · e2e ✅ 114 passed.

## Sonnet แก้แล้ว
Commit `31d2fb5` fix(b8-temp-hours): review items

| รายการ | สิ่งที่แก้ |
|---|---|
| ขาด / ต้องแก้ 3 — test เตือนซ้ำของศูนย์ที่ไม่มีเวลาเปิด | เพิ่ม test ใน `tempHours.test.js`: ศูนย์ไม่ตั้งเวลา เปิดเหตุการณ์ตอน 01:55 และยังแจ้งซ้ำตอนกลางคืน (`notify_count` > 1) |
| ต้องแก้ 1 — ข้อความกฎ `RulesPage.jsx` | เปลี่ยนจาก suffix เป็น prefix แบบเดียวกับ ac_zone_hotter: “ในเวลาเปิดศูนย์ แจ้งเมื่ออุณหภูมิ…” + บรรทัดสั้นใต้กฎ (`data-testid="rule-hours-note"`): “ศูนย์ที่ไม่ตั้งเวลาเปิด-ปิด ตรวจตลอด 24 ชม.” แก้ `rulesTelegram.test.jsx` ให้ตรง |
| ต้องแก้ 2 — `HoursNote` หน้าศูนย์ | แยกเป็นข้อความสั้น + bullet list: เพิ่มข้อ “กฎ ‘อุณหภูมินอกเกณฑ์’ และ ‘โซนแอร์ร้อนกว่าโซนอื่น’ ตรวจเฉพาะช่วงเปิดทำการ” เพิ่ม test ใน `hoursNote.test.jsx` |
| UI 1 — วงเล็บขาดกลางประโยคที่ 390px | หายไปเพราะใช้ prefix (ตรวจภาพ `fix/staff-phone-rules-crop2.png`) ยังมี “24 / ชม.” ตัดบรรทัดเล็กน้อยในบรรทัด hint เล็ก — ยอมรับได้ |
| UI 2 — หมายเหตุหน้าศูนย์ | ตรวจภาพ `fix/admin-desktop-centre-hours.png`, `admin-phone-centre-hours.png` เห็น bullet ครบ; staff เห็นเวลาเป็นข้อความ ไม่มี note (ตามเดิม) |

Screenshot spec (`e2e/shots/b8-temp-hours.spec.js`) เพิ่มหน้าศูนย์ (admin/staff × 1280/390) → `G:\ITSC\_runs\shots\b8-temp-hours\fix\`

Checks: lint ✅ · npm test ✅ 788 + 1030 + 96 · build ✅ · e2e ✅ 114 passed (รันก่อนแก้ spec ภาพ ซึ่งไม่อยู่ใน e2e ปกติ; lint รันซ้ำหลังแก้ ✅)

## ตรวจซ้ำ (Opus)
- ขาด/ต้องแก้ 3 (test แจ้งซ้ำของศูนย์ไม่ตั้งเวลา) ✅ · ต้องแก้ 1 (prefix "ในเวลาเปิดศูนย์ …" + บรรทัด "ตรวจตลอด 24 ชม.") ✅ · ต้องแก้ 2 (bullet หน้าศูนย์มี "อุณหภูมินอกเกณฑ์") ✅ — ตรวจ diff `31d2fb5` แล้ว
- Backend ไม่เปลี่ยนจากที่ review รอบแรกยืนยันแล้ว (ปิดศูนย์ = ไม่เปิดเหตุการณ์/รีเซ็ตตัวนับ, ไม่แจ้งซ้ำ, ไม่มีเวลา = 24 ชม.) · ไม่มี migration/dependency ใหม่
- Opus แก้ `21a440b` fix(b8-temp-hours): final — "24 ชม." ตัดบรรทัดที่ 390px (หน้ากฎ + หมายเหตุหน้าศูนย์) → ใช้ non-breaking space + unit test (บรรทัด 24 ชม. อยู่ใต้กฎอุณหภูมิกฎเดียว และ "24 ชม." ไม่แยกบรรทัด)
- ภาพ `G:\ITSC\_runs\shots\b8-temp-hours\recheck\` (ก่อนแก้) + `final\` (หลังแก้): /admin/rules ทั้งหน้า + การ์ดอุณหภูมิ (admin กำลังแก้ค่า, staff อ่านอย่างเดียว), /admin/rooms/1 ส่วนเวลาเปิด-ปิด, /incidents — admin+staff × 1280/390 ไม่มี scroll แนวนอน ข้อความสอดคล้องกับกฎโซนแอร์
- Checks: lint ✅ · npm test ✅ 788 + 1032 + 96 · build ✅ · e2e ✅ 114 passed
FINAL: OK
