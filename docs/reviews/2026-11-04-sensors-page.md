# Review: หน้าเซนเซอร์ (commit 85289ee) — 2026-11-04

ผู้ review: review chat (report-only) · branch `m1-m4` · ไม่ได้แก้โค้ด

## ตรวจจริงแล้ว
- `npm test -w backend`: 288 ผ่าน · `npm test -w frontend`: 330 ผ่าน · `npm run build -w frontend`: สำเร็จ (เตือนแค่ chunk ใหญ่)
- ไม่ได้รัน E2E / ไม่ได้แตะ dev server
- RBAC ผ่าน: `POST/PATCH /api/sensors` และ `/api/calibration/*` เป็น admin-only ที่ server · หน้า `/admin/*` และ `/calibration` viewer/staff ถูกบล็อกที่ `AppLayout` (pathname) · zod ครบ (`strictObject`, enum hours) · ไม่มี `dangerouslySetInnerHTML` · UI เป็นภาษาไทย · ไม่มีการแสดง AC temp / % ในหน้านี้

## Verdict: **needs fixes** (1 high, ที่เหลือ medium/low)
ฟีเจอร์ครบตามที่ผู้ใช้ขอ (ชื่อ + MAC + เลือกศูนย์ + ข้อมูลดิบ + สอบเทียบตอนเพิ่มหรือข้าม) แต่มีบั๊ก flow เมื่อ "ไม่เลือกศูนย์" ที่ทำให้เซนเซอร์ที่เพิ่มเองหายจากรายการหลัก

## Findings

| id | severity | file:line | ปัญหา | วิธีแก้ที่แนะนำ |
|---|---|---|---|---|
| F1 | **high** | `frontend/src/pages/admin/SensorsPage.jsx:140-145` (+ `backend/src/modules/devices/repo.js:89`) | เพิ่มเซนเซอร์โดยเว้น "ศูนย์" (ฟอร์มบอกว่าเว้นได้) → backend สร้าง `state=unassigned, room_id=null` → ตรงเงื่อนไข `discovered` (unassigned && room_id==null) เดียวกับเซนเซอร์ที่ gateway ได้ยินเอง ผลคือเซนเซอร์ที่ admin เพิ่งตั้งชื่อ **ไม่อยู่ในตาราง "เซนเซอร์ทั้งหมด"** แต่ไปโผล่ในกล่องเหลือง "พบเซนเซอร์ใหม่ (ยังไม่ได้เพิ่ม)" ทั้งที่เพิ่มแล้ว ตัวกรอง "ยังไม่ระบุศูนย์" ก็ไม่มีวันเจอ (ผ่านทางเดียวกันกับ adopt-409 ที่ PATCH แค่ชื่อ, บรรทัด 50) · เทสต์ไม่ครอบคลุม (mock POST คืน unassigned แต่ไม่เคยเช็ครายการหลังเพิ่ม) | แยก "ได้ยินแต่ยังไม่ลงทะเบียน" ออกจาก "ลงทะเบียนแล้วแต่ยังไม่ติดตั้ง" เช่น (ก) migration เพิ่มคอลัมน์ `registered_at`/`named` ตั้งค่าใน POST และ PATCH-adopt แล้ว `discovered = unassigned && !registered`, หรือ (ข) ขั้นต่ำ: แสดงทุกแถวในตารางหลักพร้อมป้าย "ยังไม่ได้ติดตั้ง" และให้กล่อง discovered เฉพาะ name ที่ยังเป็นค่า default จาก ingest · เพิ่มเทสต์: เพิ่มโดยไม่เลือกศูนย์ → ต้องเห็นในตารางหลัก ไม่อยู่ใน discovered |
| F2 | medium | `backend/src/modules/readings/repo.js:108` / `routes.js:38-44` | `LIMIT 2000` ตัดข้อมูลเงียบ ๆ: ช่วง 24 ชม. ที่ interval 10 วิ = ~8,640 แถว จะเห็นแค่ ~5.5 ชม.ล่าสุด แต่หน้าเขียน "24 ชั่วโมง" และกราฟเริ่มกลางทาง ผู้ใช้เข้าใจผิดว่าเซนเซอร์เงียบ | ส่ง `truncated: rows.length === 2000` (หรือ `limit`) กลับมาแล้วแสดงข้อความ "แสดง 2,000 แถวล่าสุดจากทั้งหมด…" หรือ downsample (ทุก N แถว) สำหรับกราฟ แต่คงตารางไว้ · เพิ่มเทสต์ที่ใส่ >2000 แถว |
| F3 | medium | `frontend/src/pages/admin/SensorDetailPage.jsx:52-54` | ย้ายเซนเซอร์ไปศูนย์อื่นแล้วยังส่ง `x_m,y_m` เดิม (ไม่ส่งเลย → server ใช้ค่าเก่า) → ถ้าพิกัดเดิมอยู่นอกห้องใหม่ได้ error "พิกัดอยู่นอกขอบเขตห้อง" โดยผู้ใช้ไม่รู้ว่าพิกัดคืออะไร ถ้าอยู่ในห้องใหม่ จุดจะไปโผล่บนผังห้องใหม่ที่ไม่ได้ตั้งใจวาง | เมื่อ `roomId` เปลี่ยน ให้ส่ง `x_m: null, y_m: null` ใน body (และแจ้ง "ตำแหน่งบนผังถูกล้าง ต้องวางใหม่") หรือ block ด้วยข้อความอธิบาย · เพิ่มเทสต์ |
| F4 | medium | `frontend/src/pages/admin/SensorsPage.jsx:44-57` | 409 สำหรับ MAC ที่ `disabled`/`active` แสดงข้อความเดียว "MAC นี้มีอยู่ในระบบแล้ว" ซึ่งไม่ช่วยพนักงานไทยที่เซนเซอร์เคยถูกปิดไว้ (ควรรู้ว่าต้องไป "เปิดใช้งาน") และ error 409 ที่ได้ stale `unassigned` (race) ก็หลุดมาข้อความเดียวกัน | ใช้ `err.body.state` เลือกข้อความ: disabled → "เซนเซอร์นี้ถูกปิดใช้งานอยู่ — เปิดได้ที่หน้ารายละเอียด", active → "…ใช้อยู่ในศูนย์ X" + ลิงก์ (มีลิงก์แล้ว) · เพิ่มเทสต์เคส disabled |
| F5 | medium | `frontend/src/pages/admin/SensorDetailPage.jsx:150-182` + `CalibrationPage.jsx` Wizard | สอบเทียบเซนเซอร์ที่เพิ่งเพิ่ม (ยังไม่มีข้อมูลจาก gateway) จะ error 422 `no_sensor_data` ตอนบันทึกจุด/เริ่ม โดย UI ไม่เตือนล่วงหน้า · flow "สอบเทียบตอนนี้" ทันทีหลังเพิ่มด้วย MAC ที่ยังไม่เคยส่งข้อมูลจึงล้มได้ทุกครั้ง · ขั้น 1 ในแท็บยังมี dropdown เลือกเซนเซอร์ที่มีตัวเดียว (ซ้ำซ้อน) | ในแท็บสอบเทียบ เช็ก latest reading ของเซนเซอร์ ถ้าไม่มีให้แสดง Notice "ยังไม่ได้รับข้อมูลจากเซนเซอร์นี้ — รอสัญญาณก่อนแล้วค่อยสอบเทียบ" และ disable ปุ่มเริ่ม · ซ่อน dropdown เมื่อมี `initialSensorId` |
| F6 | medium | repo-wide (ไม่มี lint) / commit message | บั๊ก `formatTemp` ไม่ได้ import ใน `Plan3D.jsx` หลุดทั้ง unit test และ `vite build` เพราะ bundler ไม่ตรวจ identifier ที่ไม่ได้ประกาศ และ `Plan3D.test.jsx` ไม่ได้ render label ของ pin (Html/Canvas ใน jsdom) — ดูหัวข้อ "คำถาม no-undef" ด้านล่าง | เพิ่ม ESLint (ดูด้านล่าง) |
| F7 | low | `SensorDetailPage.jsx:135` | `key={r.ts}`: `readings_raw` ไม่มี unique บน (sensor_id, ts) ถ้ามี 2 แถวมิลลิวินาทีเดียวกัน React เตือน duplicate key และแถวอาจหาย/ซ้ำ | `key={`${r.ts}-${i}`}` |
| F8 | low | `SensorsPage.jsx:31, 147-150` | กด "เพิ่มเข้าระบบ" ของตัวเดิมซ้ำหลังแก้ MAC ในฟอร์มแล้ว ไม่ prefill ใหม่ (state `prefillMac` ค่าเดิมไม่เปลี่ยน effect ไม่ยิง) · ไม่เติมชื่อและไม่ focus ช่องชื่อ | ใช้ counter/obj ใหม่ทุกครั้ง (`{mac, n}`) หรือส่ง callback ลงฟอร์ม + focus ช่องชื่อ |
| F9 | low | `readings/routes.js:38` | `/api/sensors/:id/raw` ให้ทุกคนที่ล็อกอิน (รวม viewer) อ่านได้ — สอดคล้องกับ `/readings/history?bucket=raw` และเทสต์ตั้งใจใช้ viewer แต่ spec ข้อ 8 ระบุหน้าเป็น admin-only | ยืนยันกับผู้ใช้ว่าตั้งใจ ถ้าไม่ ให้เปลี่ยนเป็น `requireRole('admin')` และเพิ่มเทสต์ 403 ของ viewer (ข้อมูลที่เปิดเผย: ค่า, แบต, RSSI — ความเสี่ยงต่ำ) |
| F10 | low | `CalibrationPage.jsx:73` | `onApplied?.(action)` ถูกเรียกตอน `discard` ด้วย ชื่อ callback ทำให้เข้าใจผิดและทำให้โหลดรายการซ้ำโดยไม่จำเป็น | เปลี่ยนชื่อเป็น `onFinished` หรือเรียกเฉพาะ `apply` |
| F11 | low | `SensorsPage.jsx:211` | คอลัมน์ "สอบเทียบ" ใช้ `s.offset_c ?` — เซนเซอร์ที่สอบเทียบแล้วได้ offset = 0.00 พอดีจะโชว์ "ยังไม่สอบเทียบ" | ใช้ `s.calibrated_at != null` (มีคอลัมน์อยู่แล้ว) แสดงวันที่ + offset |
| F12 | low | `SensorsPage.jsx:101-104` | ไม่ตรวจชื่อซ้ำ (เซนเซอร์สองตัวชื่อ "โต๊ะกลาง" แยกไม่ออกในตารางและ dropdown) และ `maxLength=60` ไม่ตรงกับ backend 64 | เตือนชื่อซ้ำภายในศูนย์เดียวกัน (client) และใช้ 64 ให้ตรงกัน |

## เทสต์ที่ขาด (สรุป)
- เพิ่มโดยไม่เลือกศูนย์ → ตำแหน่งในรายการ (F1)
- raw >2000 แถว / flag truncated (F2)
- เปลี่ยนศูนย์ใน Info tab ต้องล้างพิกัด (F3)
- 409 กรณี disabled (F4)
- สอบเทียบเมื่อไม่มีข้อมูล (F5)
- `Plan3D`: ไม่มีเทสต์ที่ render label ของเซนเซอร์/แอร์ (ต้นเหตุที่บั๊ก formatTemp หลุด)

## คำถาม: ควรเพิ่ม `no-undef` lint หรือไม่?
**ควรเพิ่ม** — เป็นการป้องกันราคาถูกสำหรับบั๊กคลาสนี้ (ลืม import) ที่ยืนยันแล้วว่าทั้ง vitest และ `vite build` จับไม่ได้ (repo ไม่มี ESLint เลย: ไม่พบ config/dependency)

- เหตุผล: ไฟล์ที่ผ่านการ build แต่ error ตอน runtime เฉพาะ branch ที่ jsdom ไม่ได้ render (Three.js `Html` label ใน Canvas) — lint จับได้ตั้งแต่ static
- ข้อเสนอขั้นต่ำ (flat config `eslint.config.js` ที่ root):
  - `@eslint/js` recommended (มี `no-undef`, `no-unused-vars`) + `eslint-plugin-react` เปิด `react/jsx-no-undef` (จับ component ที่ไม่ได้ import) + `eslint-plugin-react-hooks`
  - globals: browser + node ตามโฟลเดอร์ (frontend = browser, backend/simulator/e2e = node), vitest globals ในไฟล์ `*.test.*`
  - สคริปต์ `npm run lint` (root, `eslint .`) และเพิ่มเข้า checklist ก่อน commit/`npm test` ของ CLAUDE.md §4
  - เริ่มด้วยเปิดเฉพาะ `no-undef` + `react/jsx-no-undef` เป็น error ส่วนกฎอื่นเป็น warn เพื่อไม่ต้องไล่แก้ทั้ง repo ก่อน
- เสริม: เพิ่ม smoke test render `Plan3D` ที่ mock `@react-three/fiber`/`drei` ให้ render children แบบ DOM เพื่อให้ label เซนเซอร์/แอร์ถูก execute จริง (เทสต์ + lint ป้องกันคนละชั้น)
