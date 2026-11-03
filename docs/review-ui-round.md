# Code review: รอบ UI (ui-3d + ui-floor2 + ui-review) หลัง merge เข้า `m1-m4`

ผู้ตรวจ: agent “reviewer” · วันที่ 3 พ.ย. 2569 · ขอบเขต: diff ของ `ui-3d` (รวมงาน ui-floor2: วางแอร์/เซนเซอร์ใน 2D/3D
แบบฉบับร่าง + ย้อนกลับ/ทำซ้ำ + บันทึก) และ `ui-review` (UI review, “ตั้งค่าศูนย์”, เวลาเปิด-ปิดรายวัน) เทียบกับ
spec, Global Constraints ของ plan M1–M4 และ `docs/ui-review.md`

ระดับ: **Critical** ข้อมูลเสีย/ความปลอดภัย · **Important** ผู้ใช้ทำงานไม่สำเร็จหรือเสียงานโดยไม่รู้ตัว, ขัด spec ·
**Minor** ขัดเกลา/ความสม่ำเสมอ/หนี้ทางเทคนิค

สถานะ: ✅ แก้แล้วในรอบนี้ (TDD, commit อ้างอิง) · ⏭ ยังไม่แก้ (เหตุผล)

## สรุป

- Merge: `ui-3d` แล้ว `ui-review` (`--no-ff`) conflict เดียวคือ `docs/user-guide.md` (รวมทั้งสองฝั่ง) ไม่มี conflict ในโค้ด
  เพราะสอง branch แตะไฟล์ไม่ซ้ำกัน แต่มีจุดที่ “ต่อกันไม่สนิท” 2 จุด (I2, I3)
- ไม่พบ Critical · Important 3 ข้อ แก้ครบ · Minor 14 ข้อ แก้ 1 ข้อ
- ตรวจแล้วผ่าน: RBAC ฝั่ง server (`PUT /api/rooms/:id/hours` = admin + audit), ไม่มี `dangerouslySetInnerHTML`,
  ไม่มี 18/26 hardcode ในโค้ด (มีแค่ใน test/คอมเมนต์), ไม่มีโค้ดอ่าน `rooms.open_time/close_time/open_days`
  (repo ตัดคอลัมน์เดิมออกจากผลลัพธ์), timezone ของกฎแอร์ใช้ `config.timezone` และวันตามเวลาท้องถิ่น
  (มี test ข้ามเที่ยงคืนตามเวลาไทย), E2E global-setup ได้ห้อง 1 พร้อม `room_hours` จันทร์–ศุกร์ 08:00–20:00 จาก
  migration 004, `/admin/devices` redirect ไป `/admin/rooms` (มี test), ฉบับร่างผังไม่ถูกเขียนก่อนกด บันทึก
  (unit test ตรวจว่าไม่มี request ที่ไม่ใช่ GET + E2E ตรวจจาก API), ย้อนกลับ/ทำซ้ำ/ยกเลิกทั้งหมด/เตือนก่อนออกผ่านลิงก์
  และรีเฟรชทำงาน

## Important

| # | ไฟล์:บรรทัด | ปัญหา | วิธีแก้ | สถานะ |
|---|---|---|---|---|
| I1 | `frontend/src/floorplan/useUnsavedGuard.js:9` (เดิม) | ปุ่ม **Back/Forward ของเบราว์เซอร์** ออกจากหน้าผังได้ทันทีโดยไม่เตือน ฉบับร่างหายเงียบ ๆ guard ดักแค่คลิกลิงก์, beforeunload และการเปลี่ยนห้อง ทั้งที่คู่มือบอกว่า “ไปหน้าอื่น…ระบบจะถามยืนยันก่อน” | ดัก `popstate` ก่อน router: ถ้าผู้ใช้ตอบไม่ หยุด event ไม่ให้ router เห็นและย้อน step ประวัติด้วย `history.go()` (ใช้ `history.state.idx` ของ react-router) — ครั้งแรกเพิ่ม listener ใน effect ผ่าน unit test (jsdom) แต่ **ไม่ทำงานใน Chromium จริง** เพราะ listener บน `window` ถูกเรียกตามลำดับที่เพิ่ม router จึง unmount หน้าก่อน จึงย้ายไปเพิ่ม listener ตอนโหลด module (ก่อน `<BrowserRouter>`) และเพิ่ม E2E ใน Chromium | ✅ `146c456`, `d13b296` |
| I2 | `frontend/src/pages/admin/centre/SensorSections.jsx` (NewSensors) | **ความสามารถหายหลังย้ายการตั้งค่าเซนเซอร์เข้า “ตั้งค่าศูนย์”**: หน้า “อุปกรณ์” เดิมเปลี่ยนสถานะเซนเซอร์ใดก็ได้ รวมถึงปิดใช้ MAC ที่ไม่ใช่ของเรา (เช่น เซนเซอร์ห้องข้าง ๆ ที่ gateway ได้ยิน) หน้าใหม่ทำได้แค่ “เพิ่มเข้าศูนย์นี้” เซนเซอร์แปลกปลอมจึงค้างใน “เซนเซอร์ใหม่ที่ยังไม่ผูก” และแถบเตือนตลอดไป และเซนเซอร์ที่ `state=disabled, room_id=null` (สร้างได้จากหน้าเดิม และ API ยังยอม) ไม่แสดงที่ไหนเลย เปิดใช้คืนไม่ได้ | ปุ่ม **ไม่ใช้เซนเซอร์นี้** (ถามยืนยัน → `PATCH {state:'disabled'}`) และหัวข้อ **เซนเซอร์ที่ไม่ใช้** (disabled + ไม่อยู่ในศูนย์ใด) พร้อม **เพิ่มเข้าศูนย์นี้** ไม่เปลี่ยน API (ใช้ `GET /api/sensors?state=disabled` ที่มีอยู่) อัปเดตคู่มือ | ✅ `3b477f4` |
| I3 | `frontend/src/floorplan/PinPanel.jsx:76` | แผงรายละเอียดเซนเซอร์ (จาก ui-3d) บอกให้ไปแก้ชื่อที่ “จัดการ > อุปกรณ์” ซึ่ง ui-review ลบเมนูนี้ไปแล้ว — ปัญหาจากการ merge สอง branch | เปลี่ยนเป็น “จัดการ > ตั้งค่าศูนย์” + test | ✅ `87df575` |

## Minor

| # | ไฟล์:บรรทัด | ปัญหา | วิธีแก้ที่แนะนำ | สถานะ |
|---|---|---|---|---|
| M1 | `frontend/src/pages/admin/centre/SensorSections.jsx` (ลิงก์ “วางบนผังตอนนี้”/“วางบนผัง”) | หลังเพิ่มเซนเซอร์ ลิงก์ไปผังห้องแต่ต้องกดเครื่องมือ “วางเซนเซอร์” และเลือกเซนเซอร์จากรายการเองอีกรอบ (สอง branch ไม่ได้เชื่อมกัน) | ส่ง `&placeSensor=<id>` แล้วหน้าผังเปิดเครื่องมือ วางเซนเซอร์ พร้อมเลือกเซนเซอร์ตัวนั้นไว้ (admin เท่านั้น) | ✅ `b4e9a72` |
| M2 | `frontend/src/pages/FloorplanPage.jsx:287` | ระหว่างกำลังบันทึก (request ยังไม่จบ) ยังแก้ผังต่อได้ ถ้าแก้รายการเดียวกับที่กำลังบันทึก `committed` จะลบรายการนั้นทิ้งพร้อมการแก้ใหม่ | ปิดเครื่องมือระหว่าง `saving` หรือให้ `committed` ลบเฉพาะรายการที่ยังเหมือนตอนส่ง | ⏭ ช่วงเวลาสั้นมาก (ไม่กี่ร้อย ms) |
| M3 | `frontend/src/layout/AppLayout.jsx:82` | ปุ่ม “ออกจากระบบ” เป็นปุ่ม ไม่ใช่ลิงก์ จึงไม่ผ่าน guard ฉบับร่างหายโดยไม่เตือน | ให้ guard เปิด hook ให้ layout ถามก่อน logout | ⏭ เป็นการกระทำที่ตั้งใจ ความเสี่ยงต่ำ |
| M4 | `frontend/src/pages/FloorplanPage.jsx:216,280,290` | ยืนยันด้วย `window.confirm` (ปุ่มตามภาษาเบราว์เซอร์) ขณะที่หน้าอื่นใช้ `ConfirmDialog` ภาษาไทย (ui-review G8/U1) | ใช้ `useConfirm` สำหรับ บันทึก/ยกเลิกทั้งหมด/เปลี่ยนห้อง (คำเตือนก่อนออกต้องเป็น synchronous จึงคง `window.confirm`) | ⏭ ต้องแก้ E2E ที่ผูก dialog ไว้ ควรทำรอบถัดไป |
| M5 | `frontend/src/pages/FloorplanPage.jsx:341,461` | หน้าผังไม่ใช้ `PageHeader` และมี toast ของตัวเอง (ตำแหน่งเดียวกับ `Toaster` กลาง) ไม่สม่ำเสมอกับ ui-review G4/G7 | ใช้ `PageHeader` และ `toast()` กลาง | ⏭ test/E2E ผูก `data-testid="toast"` |
| M6 | `frontend/src/floorplan/Plan2D.jsx:113` | หมุดแอร์/เซนเซอร์อยู่ใน `<svg role="img">` คลิกได้แต่กดด้วยคีย์บอร์ดไม่ได้ และ screen reader ไม่เห็นค่าบนหมุด ตำแหน่งแอร์ยังแก้ด้วยตัวเลขได้ที่ตั้งค่าศูนย์ แต่ตำแหน่งเซนเซอร์แก้ได้จากผังเท่านั้น | ทำหมุดเป็น `role="button"` + `tabIndex` + Enter เปิดแผงตัวเลข หรือเพิ่มช่อง x/y ของเซนเซอร์ในตั้งค่าศูนย์ | ⏭ |
| M7 | `frontend/src/floorplan/coords.js:74` | `pickSensorOnRay` ไม่มีโค้ดเรียกใช้แล้ว (แทนด้วย `pickPinOnRay`) เหลือแค่ test | ลบฟังก์ชันและ test ของมัน | ⏭ กติการอบนี้ห้ามลบ test |
| M8 | `frontend/src/pages/FloorplanPage.jsx:27,224` | เลือกห้องอื่นแล้ว URL ยังเป็น `?roomId=` เดิม รีเฟรชแล้วกลับไปห้องเดิม | อัปเดต query ด้วย `history.replaceState` เมื่อเปลี่ยนห้อง | ⏭ |
| M9 | `backend/src/modules/devices/routes.js:129` | audit `devices.room.hours` เก็บแค่เลขวัน ไม่เก็บเวลา ดูย้อนหลังไม่ได้ว่าเปลี่ยนจากกี่โมงเป็นกี่โมง | เก็บ `hours` ทั้งชุด (≤ 7 แถว) ใน detail | ⏭ ไม่กระทบ contract แต่เป็น backend รอบนี้ไม่จำเป็น |
| M10 | `frontend/src/pages/admin/centre/HoursEditor.jsx:66` | คอลัมน์ปุ่ม “คัดลอก…” ไม่มี `data-label` ในโหมด `table-stack` (มือถือ) | ใส่ `data-label=""` เหมือนตารางอื่น | ⏭ |
| M11 | `frontend/src/floorplan/Legend.jsx:22` | คำว่า “heatmap:” เป็นภาษาอังกฤษ | “แผนที่ความร้อน:” (คู่มือ/spec ใช้คำว่า heatmap จึงยังไม่เปลี่ยน) | ⏭ |
| M12 | `frontend/src/pages/FloorplanPage.draft.test.jsx` (test Back) | test ใน jsdom ผ่านแม้ implementation แรกจะใช้ไม่ได้ใน Chromium เพราะ jsdom เรียก listener ต่างลำดับ — ความครอบคลุมจริงมาจาก E2E | คง unit test ไว้ (ตรวจพฤติกรรม ยืนยัน/ไม่ยืนยัน) และพึ่ง E2E สำหรับลำดับ event | ℹ️ บันทึกไว้ |
| M13 | `backend/src/modules/devices/hours.js:18` | หาเที่ยงคืนท้องถิ่นด้วยการลบเวลาของวัน ใช้ไม่ได้กับเขตเวลาที่มี DST (เขียนไว้ในคอมเมนต์) | ใช้ได้กับ Asia/Bangkok ซึ่งเป็นเขตเวลาธุรกิจตาม plan | ℹ️ ยอมรับได้ |
| M14 | `frontend/src/pages/admin/centre/SensorSections.jsx:147` | ปุ่มในตารางยังเป็นภาษาอังกฤษ “Calibration” | ui-review ตั้งใจคงไว้ (spec/คู่มือใช้คำนี้) | ℹ️ ยอมรับได้ |

## ข้อสังเกตด้านคุณภาพ test

- test ใหม่ของทั้งสอง branch ตรวจพฤติกรรมที่ผู้ใช้เห็น (ข้อความ, role, request ที่ส่งจริง) ไม่ผูกกับ state ภายใน
  ส่วน `floorDraft.test.js` ทดสอบ API ของ module (`listChanges`, `summarize`) ไม่ใช่โครงสร้างภายใน
- ไม่มี test ถูกลบ/skip ในรอบนี้ การแก้ test ที่มีอยู่: `centre.test.jsx` เปลี่ยน href ที่คาดไว้ของลิงก์วางบนผัง (M1)
  ซึ่งตั้งใจเปลี่ยนพฤติกรรม

## ตรวจด้วยตา

ภาพหน้าจอ `/`, `/floorplan` (2D, 3D, admin) และ `/incidents` อยู่ที่ `G:\ITSC\_runs\reviewer\` รายละเอียดใน
`G:\ITSC\_runs\NOTES-reviewer.md`
