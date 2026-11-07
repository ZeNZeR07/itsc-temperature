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
