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
