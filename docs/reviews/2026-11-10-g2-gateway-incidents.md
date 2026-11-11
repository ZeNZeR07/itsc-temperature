VERDICT: NEEDS_FIXES

Review of `7312008..88e5909` (part 1 `aa0e17b`, part 2 `88e5909`) — Opus, 2026-11-11.

## ขาด
- ไม่มี. Part 1 ข้อ 3 ("เปลี่ยน Wi-Fi/MQTT" ระยะไกล): ตรวจแล้ว หน้า `/admin/gateways/:id` ไม่มีช่อง broker host (เปลี่ยนแค่ Wi-Fi + รหัส MQTT) จึงไม่มีอะไรต้องตรวจ; `PUT install/defaults` ปฏิเสธ loopback แล้ว ✔

## ต้องแก้
1. `backend/src/modules/incidents/service.js:173` `stillAbnormal` — เหตุการณ์แอร์ (`target_kind='ac_zone'`) เป็น false เสมอ เพราะ engine เก็บ rule_state เป็น `('ac', ac.id)` ทีละเครื่อง (`rules/engine.js:137-146`) ไม่ใช่ `ac_zone` → กด ซ่อมแล้ว ตอนโซนแอร์ยังร้อนก็ไม่ถาม; ข้อความ "แอร์ยังผิดปกติอยู่" (`lib/incidents.js:146`) ไม่เคยถูกใช้ — แก้: ac_zone ให้เช็ค `detail.acIds` ว่ามีเครื่องไหน `active` + test
2. `IncidentDetailPage.jsx:218-221` — ผล "แจ้งทาง Telegram แล้ว / ยังไม่ได้ส่ง" อยู่ใน state ของหน้าเท่านั้น: รีโหลดหรือเจ้าหน้าที่อีกคนเปิดดู ไทม์ไลน์มีแค่ "แจ้งช่าง · e2e_staff" ไม่รู้ว่าต้องโทรหรือยัง (SUMMARY P8 ขอ "toast/ไทม์ไลน์บอกผล") — แก้: เก็บช่องทางใน event ของ `technician_requested` (เช่น note/detail `telegram:false`) แล้วแสดงในไทม์ไลน์ "แจ้งช่าง (ไม่ได้ส่ง Telegram)"
3. `incidents/service.js:315` + `notifier/telegram.js:40` — ตอน Telegram ไม่ได้ตั้งค่า ข้อความ "🛠 แจ้งช่าง" ยังถูก enqueue และจะถูกส่งทันทีที่ตั้งค่า Telegram ในวันหลัง (ข้อความเก่าค้าง) ขัดกับที่หน้าบอกว่า "ยังไม่ได้ส่ง" — แก้: ไม่ emit/enqueue `technician_requested` เมื่อ `telegramConfigured()` เป็น false (ส่งเป็น flag จาก route) + test
4. `backend/src/modules/gatewaycmd/addresses.js:9` — บนเครื่องนี้จริงได้ `Tailscale 100.78.0.44`, `Wi-Fi 2 192.168.2.109`, `vEthernet (Default Switch) 172.18.176.1`: ปุ่มแรกคือ Tailscale/Hyper-V ที่บอร์ดเข้าไม่ถึง และ hotspot ของ Windows ชื่อ `Local Area Connection* N` ไม่ใช่ "Mobile Hotspot" (E2E mock ชื่อไว้ จึงไม่เห็น) — แก้: ตัด/ย้ายไปท้าย vEthernet/Tailscale/VirtualBox/VMware/100.64.0.0/10, ตั้งชื่อ 192.168.137.x = "Mobile Hotspot" และเรียง hotspot/Wi-Fi/Ethernet ก่อน + test
5. `IncidentsPage.jsx:140` — ลิงก์จากหน้าภาพรวม (`DashboardPage.jsx:46,258`) ใส่ `?state=active` → `params.has('state')` ทำให้ตอนว่างขึ้น "ลองเปลี่ยนตัวกรองเป็น ทั้งหมด" แทน "ทุกเรื่องปิดแล้ว ดูย้อนหลังได้ที่ ปิดแล้ว" — แก้: ถือว่า `state===DEFAULT_STATE` = ไม่มีตัวกรอง (หรือให้ dashboard ลิงก์ `/incidents` เฉย ๆ) + test

## UI (ภาพหน้าจอ)
ภาพทั้งหมด `G:\ITSC\_runs\shots\g2-gateway-incidents\opus\` (1280 + 390, admin/staff/viewer). ตรวจแล้ว: /incidents (ค่าเริ่มต้น, เปิด "ปิดแล้ว", ทั้งหมด, ว่าง), /incidents/:id (เปิดอยู่, แจ้งช่างแล้ว, หลังแจ้งช่าง, dialog ซ่อมแล้ว, viewer), /, /admin/gateways/install (ว่าง+ปุ่ม IP, กด IP, localhost ถูกปฏิเสธ), /admin/gateways, /admin/gateways/:id, /admin/system, /admin/telegram. การ์ด 2 บรรทัด, ปิดแล้ว (N) แบบพับ, dialog ไม่ล้นจอ ✔
1. `admin-phone-install-01-empty-with-suggestions.png` — placeholder ยาวโดนตัด "…ในเครือข่" — แก้: placeholder "เช่น 192.168.137.1" ส่วนคำอธิบายย้ายไป hint
2. `admin-desktop-install-03-localhost-refused.png` — ใต้ช่อง broker มี 3 บรรทัดซ้ำความ: hint "(ห้ามเป็น localhost…)" + error แดง "บอร์ดต่อ localhost ไม่ได้…" — แก้: ซ่อน hint ตอนมี error (หรือ hint สั้นลงไม่พูดเรื่อง localhost)
3. `x-admin-desktop-incident-open.png` — กล่องเหลือง "ยังไม่ได้ตั้งค่า Telegram" สำหรับ admin ไม่มีลิงก์ไปแก้ — แก้: admin เห็นลิงก์ "ตั้งค่า Telegram" → `/admin/telegram`
4. `staff-desktop-07-detail-after-notify.png` — หลังแจ้งช่าง มีกล่องเหลืองซ้อน 2 กล่องติดกันด้านบน (ผลการส่ง + ต้องทำอะไรต่อ) แข่งกันดึงสายตา — แก้: รวมผลการส่งเข้าไปในกล่อง "ต้องทำอะไรต่อ" ("…ยังไม่ได้ส่ง Telegram — โทรแจ้งช่างเอง") พร้อมกับข้อ ต้องแก้ 2

## Opus แก้แล้ว
- ไม่มี (ทุกอย่างทำงาน ไม่มีช่องโหว่ RBAC: `install/addresses` admin only, `notify-channel` staff/admin, viewer 403 — มี test)

Checks: lint ✔ · npm test ✔ (634 + 821 + 25) · build ✔ · E2E 89/89 ✔ · shots spec 7/7 ✔

## Sonnet แก้แล้ว
ต้องแก้
1. `stillAbnormal` ของ `ac_zone` → เช็ค `detail.acIds` ว่ามีเครื่องไหนที่ rule_state (`'ac'`, id) เป็น `active` (ไม่มี acIds ใช้ target_id) — test module + E2E (โซนแอร์ที่เครื่องที่ 2 ยังร้อน → ถามก่อน ซ่อมแล้ว)
2. ผลการแจ้งช่างเก็บถาวร: migration `020_incident_event_channel.sql` เพิ่ม `incident_events.channel` (`telegram` | `none`); route ส่ง `telegram` ที่อ่านครั้งเดียวเข้า `requestTechnician`; ไทม์ไลน์แสดง "แจ้งช่าง (ส่ง Telegram แล้ว)" / "แจ้งช่าง (ไม่ได้ส่ง Telegram)" และกล่อง "ต้องทำอะไรต่อ" แสดงผลจาก event (รีโหลด/คนอื่นเปิดก็เห็น); event เก่าไม่มี channel = ไม่เดา ไม่ขึ้นอะไร — test backend + frontend + E2E (reload)
3. Telegram ไม่ได้ตั้งค่า → ไม่ emit `incident.notify` ของ `technician_requested` จึงไม่มีข้อความค้างในคิว — test module
4. `addresses.js`: 192.168.137.x ตั้งชื่อ "Mobile Hotspot"; เรียง hotspot → Wi-Fi → Ethernet/อื่น ๆ → เครือข่ายเสมือน (vEthernet, Tailscale, VirtualBox, VMware, Docker, WSL, 100.64.0.0/10) ไว้ท้ายสุดพร้อมธง `virtual` (หน้า install แสดงกรอบประ + tooltip "บอร์ดมักเข้าไม่ถึง") — test ด้วยรายการจากเครื่องจริง
5. `?state=active` ถือเป็นค่าเริ่มต้น → ตอนว่างขึ้น "ทุกเรื่องปิดแล้ว ดูย้อนหลังได้ที่ “ปิดแล้ว”" — test

UI
1. placeholder ช่อง broker = "เช่น 192.168.137.1" (คำอธิบายย้ายไป hint)
2. ตอนมี error ซ่อน hint ใต้ช่อง broker (เหลือบรรทัดแดงบรรทัดเดียว)
3. กล่องเหลือง "ยังไม่ได้ตั้งค่า Telegram" — admin เห็นลิงก์ "ตั้งค่า Telegram" → `/admin/telegram` (staff ไม่มีลิงก์) — test
4. ผลการส่งรวมเข้าไปในกล่อง "ต้องทำอะไรต่อ" กล่องเดียว (ไม่มีกล่องเหลืองซ้อน) — ดูภาพ `G:\ITSC\_runs\shots\g2-gateway-incidents\sonnet\` (staff-desktop-07, staff-phone-07, admin-desktop-06, admin-desktop-install-03, admin-phone-install-01)

Checks: lint ✔ · npm test ✔ (639 + 826 + 25) · build ✔ · E2E 90/90 ✔ · shots spec 7/7 ✔

## ตรวจซ้ำ (Opus)
- ต้องแก้ 1–5 ตรวจโค้ดแล้วแก้จริงทุกข้อ: ac_zone เช็ค `detail.acIds` (E2E ถามก่อน ซ่อมแล้ว) · channel เก็บใน `incident_events` (migration 020) รีโหลด/viewer ก็เห็น · ไม่ตั้ง Telegram = ไม่ enqueue · addresses บนเครื่องจริงได้ `Wi-Fi 2` ก่อน, Tailscale/vEthernet ท้ายสุด `virtual` · `?state=active` ตอนว่างขึ้น "ทุกเรื่องปิดแล้ว"
- UI 1–4 ตรวจภาพใหม่ `G:\ITSC\_runs\shots\g2-gateway-incidents\final\` แล้ว: placeholder สั้นไม่โดนตัด (phone), error แดงบรรทัดเดียวแทน hint, admin มีลิงก์ "ตั้งค่า Telegram", ผลการส่งอยู่ในกล่อง "ต้องทำอะไรต่อ" กล่องเดียว, ชิป Tailscale เป็นกรอบประท้ายสุด, viewer เห็น "แจ้งช่าง (ไม่ได้ส่ง Telegram)" ในไทม์ไลน์
- เพิ่มใน shots spec: ชิป virtual + ภาพ viewer เปิดเหตุการณ์ที่ staff แจ้งช่างโดยไม่มี Telegram (ไม่แก้โค้ดแอป)
- Checks: lint ✔ · npm test ✔ (639 + 826 + 25) · build ✔ · E2E 90/90 ✔ · shots spec 7/7 ✔
FINAL: OK
