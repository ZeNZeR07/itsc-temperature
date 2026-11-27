VERDICT: NEEDS_FIXES

Review g9-chart-zoom (cd66d57) by Opus — 2026-11-27. Shots: `G:\ITSC\_runs\shots\g9-chart-zoom\` (+ `review\`, extra states + `log.txt`).

## ขาด
- ไม่มีภาพ/ทดสอบกราฟแอร์ (AC incident) ใน E2E — ยังไม่ได้ดูของจริง (มีแค่ unit test)
- ไม่มีภาพ incident-mark tooltip ในหน้าเซนเซอร์ > ข้อมูลดิบ (มีแค่หน้า History)

## ต้องแก้
1. `charts/ZoomableChart.jsx:361-363` — แถบช่วงที่ยอมรับได้ใช้ `ifOverflow="extendDomain"` → แกน Y ถูกบังคับให้ครอบ 18–26 เสมอ ซูมเวลาแล้วเส้นยังแบน (ดู `review/s2-sensor-raw-24h-zoomed-*`, `calibration-compare-*`: เปรียบเทียบสอบเทียบต้องเห็นต่าง 0.x °C) — แก้: แกน Y ตามข้อมูลที่เห็น (+padding) แถบใช้ `ifOverflow="hidden"` อย่างน้อยตอนซูมและในกราฟเปรียบเทียบ
2. `pages/HistoryPage.jsx` fetchSpan / `useFinerData` — ข้อมูลละเอียดครอบไม่ทั้งช่วง (ขอบ raw 30 วัน หรือเซนเซอร์ขาดช่วง) → ส่วนที่ไม่มี raw ว่างเปล่า ทั้งที่มีค่า 1 นาที (`review/h6-30d-zoomed-admin-desktop.png` 06:20–08:40 ว่าง) — แก้: เติมจุดหยาบนอกช่วงที่ finer มี หรือขอ `1m` แทนเมื่อ raw ไม่ครอบ
3. `charts/ZoomableChart.jsx:152-186` IncidentMark — คีย์บอร์ด: popover เปิดตอน focus แต่ปิดตอน blur → Tab ไปถึงลิงก์ "ดูเหตุการณ์" ไม่ได้ (focus หลุดไป body, ดู tab log) — แก้: ปิดเมื่อ focus ออกนอก span จริง (เช็ค `relatedTarget`)
4. ZoomableChart incident marks — เหตุการณ์ที่ห่างกันไม่กี่นาทีซ้อนเป็นสามเหลี่ยมเดียว ชี้ได้แค่อันบน (Playwright: "subtree intercepts pointer events", `review/h3-marks-overlap-hover-*`) — แก้: รวม mark ที่ห่าง < ~12px เป็นอันเดียว แสดงจำนวน และ popover แสดงทุกรายการ
5. popover เหตุการณ์ไม่บอกชื่อเซนเซอร์ (History มีหลายเส้น "อุณหภูมิเกินเกณฑ์" อย่างเดียวไม่รู้ว่าตัวไหน) — แก้: เพิ่มชื่อเซนเซอร์ใน mark/popover
6. `admin/SensorDetailPage.jsx` RawTab — เมื่อ truncated (เกิน 2000 แถว) `full` = ช่วงของ 2000 แถวล่าสุดเท่านั้น ซูมไปช่วงเก่าของ 24 ชม. ไม่ได้ — แก้: truncated ให้ `full = [now - hours, now]`
7. `charts/useIncidentMarks.js:37` — `limit=200` ช่วงยาว (30 วัน–1 ปี) เหตุการณ์เก่าหายเงียบ ๆ — แก้: ไล่หน้า (`before`) หรือบอกว่าแสดงไม่ครบ
8. `ZoomableChart.jsx:198` slider บนจอกว้างเป็น `md:sr-only` แต่ยัง Tab ถึง → focus อยู่บนของที่มองไม่เห็น — แก้: แสดงเมื่อ focus (`focus-within`) หรือแสดงตลอด
9. `pages/DashboardPage.test.jsx` — commit เปลี่ยนทั้งไฟล์จาก CRLF เป็น LF (diff 777 บรรทัด ทั้งที่แก้จริง ~25) — แก้: คืน line ending เดิม

## UI (ภาพหน้าจอ)
ตรวจแล้ว (1280/390 × admin/staff, viewer บน History/ภาพรวม/เหตุการณ์): ประวัติ (พัก/ลากเลือก/โหลดละเอียด/ซูม/ศูนย์ปิด/tooltip เหตุการณ์/ค่าดิบ/วันนี้/30 วัน), ภาพรวม, เหตุการณ์ (รายการ+รายละเอียด+ซูม), เซนเซอร์ > ข้อมูลดิบ 6/24 ชม.+ซูม, สอบเทียบ > เปรียบเทียบ. ปัดบนกราฟบนมือถือ = หน้าเลื่อนปกติ (scrollY 306→484) ✓ ไม่มี scroll แนวนอน ✓
1. ทุกกราฟ — ดูข้อ 1 ด้านบน (เส้นแบนตอนซูม) ปัญหาที่เห็นชัดสุดในภาพ
2. `history-5-zoomed-closed-hours-*`, `review/h5-*` — ซูมเข้าช่วงปิดทั้งหมด แถบเขียว+เทาทับกันเป็นสีเขียวหม่นทั้งกราฟ อ่านยาก — แก้: ช่วงศูนย์ปิดวาดทับแถบเขียว (ลำดับ layer) หรือใช้ลายเส้นทแยง
3. `history-3-zoomed-sliders-*-phone` — "รีเซ็ตซูม" ตกบรรทัดใหม่ใต้ข้อความช่วงที่ซูม (ปุ่มลอยซ้าย) — แก้: ให้ปุ่มชิดขวาบรรทัดเดียวกับข้อความ หรือย้ายไปบรรทัด slider

## Opus แก้แล้ว
- `3a929f9` E2E g9 2 ตัวพังในการรันเต็ม (เหตุการณ์ของ global-setup ทำให้มี mark 2 อัน) → หา mark ของเหตุการณ์ที่ seed แทน
- `820a657` ลากซูมได้ from/to เป็นทศนิยม → API ตอบ 400 ข้อมูลละเอียดไม่มาเลย → `clampDomain` ปัดเป็นมิลลิวินาทีเต็ม (+unit, E2E เช็ค 200)
- `3ab1ca8` ซูมเข้าช่วงที่ไม่มี raw (เก่ากว่า 30 วัน/ขาดช่วง) → กราฟทั้งกล่องรวมปุ่ม "รีเซ็ตซูม" หายไป ผู้ใช้ติดอยู่ → `fetchSpan` คืน null = ใช้ข้อมูลหยาบต่อ (+unit, page, E2E)

Checks (หลังแก้): lint ✓ · test 808+1110+96 ✓ · build ✓ · E2E 123/123 ✓ (floorplan phone zoom พลาด 1 ครั้งในรอบแรก ไม่เกี่ยวกับ g9 รันซ้ำผ่าน)

## Sonnet แก้แล้ว
| รายการ | แก้อย่างไร |
|---|---|
| ขาด: กราฟแอร์ใน E2E | `e2e/g9-seed.js` seed เหตุการณ์แอร์ (`ac_slow_cooldown`) + ค่าประมาณ; E2E "aircon incident page" (ซูม, ไม่มี % ความมั่นใจ, legend "~แอร์"); ภาพ `incident-ac*` |
| ขาด: incident-mark tooltip หน้าเซนเซอร์ | E2E "sensor page, raw tab" (hover mark → ชื่อเหตุการณ์ + ชื่อเซนเซอร์ + ลิงก์); ภาพ `sensor-raw-incident-tooltip-*` (เดสก์ท็อป/มือถือ) |
| 1. แกน Y แบน | ซูมอยู่/`tightY` → แกน Y ตามค่าที่เห็น (+padding) และแถบใช้ `ifOverflow="hidden"`; ภาพรวมที่ไม่ซูมคงเดิม; กราฟเปรียบเทียบสอบเทียบใช้ `tightY` (unit + E2E เช็คแกน ≥ 20) |
| 2. ข้อมูลละเอียดไม่ครอบ | `charts/mergeSeries.js` (`fillSeries`, `hasEdgeGap`): เมื่อ raw ไม่ถึงขอบช่วง (>10 นาที) ขอ `1m` เพิ่ม แล้วเติมจุดหยาบนอกช่วงที่ finer มี (unit + HistoryPage.zoom test) |
| 3. คีย์บอร์ด Tab ไปลิงก์ | `onBlur` ที่ span ของ mark เช็ค `relatedTarget` — ปิดเมื่อโฟกัสออกนอก mark จริง (unit) |
| 4. mark ซ้อนกัน | `clusterMarks` (zoom.js): mark ห่าง < 12px รวมเป็นอันเดียว มีตัวเลขจำนวน popover แสดงทุกรายการ (unit ทั้ง helper และ component) |
| 5. ชื่อเซนเซอร์ | `useIncidentMarks` ใส่ `sensorName` (จาก `target.name`); mark/popover แสดงชื่อ |
| 6. RawTab truncated | ถ้าเกิน 2000 แถว `full = [โหลดเมื่อ − ชั่วโมง, โหลดเมื่อ]` ซูมไปช่วงเก่าของ 24 ชม. ได้ (unit 2 ตัว) |
| 7. limit=200 | `useIncidentMarks` ไล่หน้าด้วย `before` (สูงสุด 10 หน้า = 2000 รายการ, หยุดเมื่อไม่คืบหน้า) (unit) |
| 8. slider `md:sr-only` | เพิ่ม `md:focus-within:not-sr-only` — โผล่ตอนโฟกัสด้วยคีย์บอร์ด |
| 9. CRLF | `DashboardPage.test.jsx` คืน CRLF (diff เทียบก่อน g9 เหลือ ~27 บรรทัด); `IncidentDetailPage.jsx` คง CRLF |
| UI 2. ศูนย์ปิดทับแถบเขียว | ศูนย์ปิดวาดหลังแถบ เป็นลายเส้นทแยง (pattern) + legend แบบลายเส้น — ยังเห็นแถบเขียวใต้ลาย |
| UI 3. "รีเซ็ตซูม" ตกบรรทัด | แถวหัวไม่ wrap: ข้อความ `flex-1 min-w-0`, ปุ่ม `ml-auto shrink-0` ชิดขวาบรรทัดเดียวกัน (ดูภาพมือถือ) |
| เพิ่มเติม (พบจากภาพ) | กราฟแอร์: legend/tooltip เขียน "เซนเซอร์ เซนเซอร์ 1" ซ้ำคำ → ใช้ชื่อเซนเซอร์ตรง ๆ (+assert ใน incidents.test) |

Checks: lint ✓ · test 808+1129+96 ✓ · build ✓ · E2E 125/125 ✓. ภาพ: `G:\ITSC\_runs\shots\g9-chart-zoom\` (1280/390 × admin/staff, viewer บน History/ภาพรวม/เหตุการณ์) เปิดดูแล้ว: calibration-compare-zoomed, history-5-zoomed-closed-hours, history-3-zoomed-sliders (phone), sensor-raw-incident-tooltip, incident-ac-zoomed, history-4-incident-tooltip (phone).

## ตรวจซ้ำ (Opus)
- ข้อ 1–9 + UI 2–3 + ขาด 2 ข้อ ตรวจโค้ด (40b3ea1) และภาพใหม่ `shots\g9-chart-zoom\recheck\` แล้ว: แกน Y ตามข้อมูลตอนซูม/สอบเทียบ ✓, ศูนย์ปิดลายทแยงทับแถบ ✓, "รีเซ็ตซูม" บรรทัดเดียวบนมือถือ ✓, mark ซ้อนรวมเป็น "2" + popover มีชื่อเซนเซอร์ ✓, Tab จาก mark ถึง "ดูเหตุการณ์" ✓, slider โผล่ตอนโฟกัส ✓, กราฟแอร์ "~" ไม่มี % ✓
- ข้อ 2 ยังขาดกรณีเดียว: ซูมช่วงที่เก่ากว่า raw ทั้งหมด (raw ว่าง) ไม่ขอ `1m` → ค้างที่ข้อมูลรายชั่วโมง — Opus แก้แล้ว (HistoryPage ขอ `1m` เมื่อเซนเซอร์ใดไม่มี raw เลย + unit test)
- เพิ่ม `e2e/shots/g9-recheck.spec.js` (mark รวม, คีย์บอร์ด, ซูมข้ามขอบ raw 30 วัน, ศูนย์ปิดบนมือถือ)
- Checks: lint ✓ · test 808+1130+96 ✓ · build ✓ · E2E 125/125 ✓
FINAL: OK
