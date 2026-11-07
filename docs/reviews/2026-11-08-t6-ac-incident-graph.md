VERDICT: NEEDS_FIXES

# Review t6-ac-incident-graph (Opus) — 339c0ce
Endpoint `GET /api/incidents/:id/ac-graph` (zod params, requireAuth; viewer อ่านได้ เหมือน detail — สอดคล้อง RBAC เดิม) + กราฟ `~` ค่าประมาณ + เซนเซอร์ใกล้สุด 3 ตัว + เส้นแนวตั้ง เปิด/แจ้งช่าง/ซ่อมแล้ว ครบตามโจทย์ ไม่มี % ความมั่นใจใน response/UI

## ขาด
- ไม่กรองค่าประมาณที่ความมั่นใจต่ำ: spec/CLAUDE.md §5 ให้แสดง `~ ข้อมูลไม่พอ` เมื่อข้อมูลไม่พอ แต่กราฟวาด `est_temp` ทุกแถวและ tooltip เรียก `formatEstimate(v)` (enough=true เสมอ)

## ต้องแก้
1. backend/src/modules/incidents/service.js:157 (`acs.map … estimates.all`) — ส่งเฉพาะจุดที่ `confidence >= min_confidence` (ใช้ตรรกะเดียวกับ analysis/routes.js:36-49) หรือส่ง `enough` ต่อจุด (boolean ไม่ใช่ตัวเลข) แล้ว frontend เว้นช่อง/แสดง "~ ข้อมูลไม่พอ"; ถ้าไม่มีจุดที่พอเลย แสดง "~ ข้อมูลไม่พอ" แทน "ไม่มีข้อมูลค่าประมาณ…" + test ทั้งสองฝั่ง
2. backend/src/modules/incidents/service.js, routes.js, frontend/src/pages/IncidentDetailPage.jsx — commit แปลงทั้งไฟล์เป็น CRLF (diff 680+/403- ทั้งที่แก้จริง ~280 บรรทัด, ไฟล์อื่นใน repo เป็น LF) → แปลงกลับเป็น LF ใน commit แยก
3. frontend/src/pages/IncidentDetailPage.jsx:103 — รายการ marker ใช้ `formatTime` แม้กราฟยาวเกิน 1 วัน (`spansDays`) → ใช้ `formatDayTime` เมื่อ spansDays
4. frontend/src/pages/IncidentDetailPage.jsx:273 — หัวข้อ "กราฟอุณหภูมิแอร์ (ค่าประมาณ)…" ใช้ `isAcIncident(type)` แต่เงื่อนไขแสดงกราฟ (บรรทัด 125) เช็ค target_kind ด้วย → ใช้เงื่อนไขเดียวกัน
5. frontend/src/pages/IncidentDetailPage.jsx:46-51 — เหตุการณ์ที่ยังเปิดอยู่: กราฟไม่ refresh ตามเวลา (`to = now` ตอน fetch ครั้งเดียว) → refetch ทุก ~1 นาทีขณะ state ยัง active (หรือเมื่อ socket แจ้ง)
6. frontend/src/pages/incidents.test.jsx — ยังไม่มี test ac_zone หลายแอร์ (หลายเส้น) และ marker "กลับสู่ปกติ" (auto_resolved)

## Opus แก้แล้ว
- การย่อจุด (MAX_POINTS=600) ไม่ทำงานเลย: better-sqlite3 bind ตัวเลขเป็น REAL → `(ts_min / @b) * @b` ไม่ปัดเศษ → เหตุการณ์ยาวหลายวันส่งทุกนาที (หมื่นจุด/เส้น) และ `bucketMin` โกหก → เปลี่ยนเป็น `ts_min - (ts_min % @b)` + test "long windows are thinned…" (fail ก่อน → ผ่าน) — commit `fix(t6-ac-incident-graph): bucket thinning works with REAL-bound params`

Checks (หลังแก้): lint ✓ · npm test ✓ (326+394+9) · build ✓ · E2E 20/20 ✓

## Sonnet แก้แล้ว
- **ขาด / ต้องแก้ 1 (ค่าประมาณความมั่นใจต่ำ)** — `min_confidence` แยกเป็น `analysis/min-confidence.js` (ใช้ร่วมกับ `analysis/routes.js`, พฤติกรรมเดิม) · `acGraph` คำนวณ `AVG(confidence)` ต่อ bucket แล้วส่งแต่ `{ts, est, enough}` (`est: null` เมื่อไม่พอ, ไม่ส่งตัวเลขความมั่นใจ) · frontend: จุดที่ไม่พอทำให้เส้นขาด + หมายเหตุ "~ ข้อมูลไม่พอ" + tooltip แสดง "~ ข้อมูลไม่พอ"; ถ้าไม่มีจุดที่พอเลยแสดง "~ ข้อมูลไม่พอ" แทนข้อความเดิม · test: backend (low-confidence withheld, ไม่มีเลขรั่ว), frontend (ทั้งหมดไม่พอ / บางจุดไม่พอ)
- **2 (CRLF)** — แปลง service.js, routes.js, IncidentDetailPage.jsx กลับเป็น LF ใน commit แยก `chore(t6-ac-incident-graph): convert files back to LF`
- **3 (marker เวลา)** — รายการ marker ใช้ `formatDayTime` เมื่อ `spansDays` + test (กราฟยาว 30 ชม.)
- **4 (หัวข้อ)** — หัวข้อและเงื่อนไขกราฟใช้ `hasAcGraph(incident)` ตัวเดียวกัน + test (AC-type บน gateway ไม่ขึ้นหัวข้อกราฟแอร์)
- **5 (refresh)** — เหตุการณ์ที่ยัง active (open/technician_requested) refetch กราฟทุก 60 วินาที, เหตุการณ์ปิดแล้วไม่ poll + test 2 ข้อ (fake timers)
- **6 (test)** — เพิ่ม test ac_zone หลายแอร์ (เส้นต่อแอร์) และ marker "กลับสู่ปกติ" (auto_resolved)

Checks: lint ✓ · npm test ✓ (327+401+9) · build ✓ · E2E 20/20 ✓

## ตรวจซ้ำ (Opus)
- 1 ค่าประมาณความมั่นใจต่ำ: ✓ backend ส่ง `{ts, est|null, enough}` (ไม่มีตัวเลขความมั่นใจ, test กันรั่ว) · frontend เส้นขาด + "~ ข้อมูลไม่พอ" / ทั้งหมดไม่พอแสดง "~ ข้อมูลไม่พอ"
- 2 CRLF: ✓ `git ls-files --eol` ทุกไฟล์ที่แก้เป็น i/lf w/lf, diff รวมเหลือ +473/−14
- 3 เวลา marker: ✓ `formatDayTime` เมื่อ spansDays + test · 4 หัวข้อ: ✓ `hasAcGraph()` ตัวเดียวกัน + test
- 5 refresh: ✓ poll 60 วิ เฉพาะ open/technician_requested, clearInterval ตอน unmount + test 2 ข้อ · 6 test ac_zone หลายเส้น + กลับสู่ปกติ: ✓
- ไม่พบปัญหาใหม่ ไม่ต้องแก้โค้ดเพิ่ม
- Checks (dee85ab): lint ✓ · npm test ✓ (327+401+9) · build ✓ · E2E 20/20 ✓
FINAL: OK
