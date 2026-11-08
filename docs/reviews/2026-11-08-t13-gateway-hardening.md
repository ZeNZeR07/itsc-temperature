VERDICT: NEEDS_FIXES

# Review t13-gateway-hardening (Opus) — commit 1cbf41b (vs 3ad1441)

ครบตาม task เกือบทั้งหมด: dedupe ต่อเซนเซอร์ (20 s, const + inject ได้, เทส raw/1m ไม่นับซ้ำ), `sensor_gateways` + RSSI + เลือกตัวหลักแบบ hysteresis 6 dB,
หน้า sensor detail แสดง gateway ที่ได้ยิน, simulator `--duplicate-gateway`, รหัสผ่าน MQTT ต่อ gateway เก็บเป็น hash `$7$` (รูปแบบ Mosquitto 2.x) ไม่หลุดใน API/audit,
แสดงครั้งเดียว + คัดลอก + สร้างใหม่ (มี confirm) + audit, admin-only (RBAC ที่ server), ACL `tele/<name>/#` / backend อ่าน `tele/#` ทั้ง dev broker (aedes) และ export Mosquitto,
E2E รันผ่าน broker ที่เปิด auth จริง, `.env.example` ค่าว่าง, TLS 8883 ใน docs/conf, `docs/gateway-install.md` ภาษาไทยมี checklist ครบ + ลิงก์จาก user-guide.
คำสั่ง Tasmota ทุกตัวตรวจกับ tasmota.github.io แล้ว (SetOption115/103/132, MqttFingerprint, MI32Period/Block/Option, TelePeriod, Restart 1, SSId1/Password1, Mqtt*) — ถูกต้อง ไม่มีคำสั่งที่แต่งขึ้นเอง

## ขาด
- ไม่มี (สิ่งที่ task สั่งมีครบ ข้อบกพร่องอยู่ใน "ต้องแก้")

## ต้องแก้
1. `backend/src/cli/exportMqtt.js:34` — export **เขียนทับ** `passwd` ทั้งไฟล์ → บรรทัดของผู้ใช้ backend (เพิ่มด้วย `mosquitto_passwd`) หายทุกครั้งที่ export ใหม่ (docs §4 สั่ง export ใหม่ทุกครั้งที่สร้างรหัสผ่าน gateway) → production ingest ต่อ broker ไม่ได้หลัง restart — ให้เก็บบรรทัดเดิมที่ไม่ใช่ gateway (อย่างน้อย `<MQTT_USERNAME>:`) ไว้ หรือรับ `--backend-hash`/อ่าน MQTT_PASSWORD แล้ว hash เขียนเอง + test
2. `infra/mosquitto/mosquitto.conf:16-17` — บล็อก TLS ที่ comment ไว้มี `password_file`/`acl_file` ซ้ำ (เป็น option ระดับ global เมื่อไม่ได้ตั้ง `per_listener_settings`) → ถ้า uncomment ตามคู่มือ Mosquitto จะ error "Duplicate ... value" — ลบสองบรรทัดนี้ออกจากบล็อก TLS (เหลือ listener/cafile/certfile/keyfile)
3. `backend/src/modules/devices/routes.js:198` — `POST /gateways/:id/mqtt-password` ไม่เช็ค `reserved_name` เหมือน POST /gateways: gateway ที่ topic = `MQTT_USERNAME` (สร้างได้ผ่าน broker เปิดโล่งเดิม) จะได้ hash ไปอยู่ใน `passwd` ชื่อเดียวกับ backend — ตอบ 400 `reserved_name` + test
4. `docs/gateway-install.md:192` — แถว "ค่าเหมือนเดิมซ้ำ ๆ" บอกว่าระบบนับค่าซ้ำเป็นครั้งเดียว แต่ Tasmota ส่งซ้ำทุก TelePeriod (60 s) > หน้าต่าง 20 s จึง **ไม่ถูก dedupe** และกฎ "เซนเซอร์ออฟไลน์" ก็ไม่เตือนเพราะยังมีค่าเข้า — แก้ข้อความให้ตรงพฤติกรรม (หรือถ้าต้องการจับค่าค้าง ให้เพิ่มกฎ/ตรวจ "ค่าไม่เปลี่ยนนาน X นาที" เป็นงานแยก)
5. (เล็ก) `backend/src/modules/devices/repo.js` `listSensorGateways` — ป้าย "ใช้ค่าจากตัวนี้" = ตัวที่ RSSI ดีสุด แต่ค่าที่บันทึกจริงคือตัวที่ **มาถึงก่อน** (deduper ไม่ดู gateway) ค่าเท่ากันจึงไม่ผิดตัวเลข แต่ป้ายสื่อผิด — เปลี่ยนเป็น "gateway หลัก" หรือให้ deduper รับเฉพาะ owner เมื่อทั้งสองได้ยินในหน้าต่าง
6. (เล็ก, dev เท่านั้น) `simulator/src/broker.js:23` — aedes ตัดการเชื่อมต่อเมื่อ publish นอก ACL (Mosquitto แค่ทิ้ง) Tasmota จริงส่ง `stat/...`/`tasmota/discovery/...` ด้วย → ถ้าเอา gateway จริงมาต่อ dev broker แบบเปิด auth จะหลุดวนซ้ำ — ระบุใน docs §4/§11 ว่าใช้ dev broker auth กับ simulator เท่านั้น

## Opus แก้แล้ว
- ไม่มี — ไม่พบส่วนที่ใช้งานไม่ได้ (เทส/ฟีเจอร์) หรือช่อง RBAC/ความปลอดภัยที่เปิดอยู่จริง (ข้อ 1–3 เกิดเฉพาะตอนติดตั้ง production)

Checks (Opus รันเอง): lint ✓ · npm test ✓ (backend 472, frontend 583, simulator 15; ไม่มี test ถูกลบ) · build frontend ✓ · Playwright 38/38 ✓

## Sonnet แก้แล้ว
- ต้องแก้ 1 (export ทับ passwd) → `renderMosquittoFiles` รับ `existingPasswd`: เก็บบรรทัดที่ไม่ใช่ gateway (ผู้ใช้ backend ฯลฯ) ไว้ แทนที่เฉพาะบรรทัด gateway; ถ้ามี `MQTT_PASSWORD` ใน .env จะเขียนบรรทัด backend (แฮช `$7$`) ให้เอง; CLI อ่าน passwd เดิมก่อนเขียน + ข้อความ next-step ปรับตามจริง; test 4 ตัว (render ×2, CLI ×2); docs §4 อัปเดต
- ต้องแก้ 2 (mosquitto.conf TLS) → ลบ `allow_anonymous`/`password_file`/`acl_file` ซ้ำออกจากบล็อก 8883 พร้อมคอมเมนต์อธิบาย
- ต้องแก้ 3 (`reserved_name`) → `POST /gateways/:id/mqtt-password` ตอบ 400 `reserved_name` เมื่อ topic = `MQTT_USERNAME` + test (ไม่มีแถวใน gateway_credentials)
- ต้องแก้ 4 (docs ค่าซ้ำ) → แก้แถว troubleshooting: dedupe 20 s ใช้เฉพาะค่าซ้ำจาก gateway สองตัว; ค่าค้างที่ Tasmota ส่งทุก 60 s ยังบันทึก และกฎ "เซนเซอร์ออฟไลน์" ไม่เตือน — ให้ตรวจเอง (ยังไม่มีกฎ "ค่าไม่เปลี่ยนนาน")
- ต้องแก้ 5 (ป้าย) → เปลี่ยน "ใช้ค่าจากตัวนี้" เป็น "gateway หลัก" ในหน้ารายละเอียดเซนเซอร์ + แก้คอมเมนต์/unit test
- ต้องแก้ 6 (aedes ตัดการเชื่อมต่อ) → ระบุใน docs §4 และ §11 ว่า broker ในตัวแบบเปิด auth ใช้กับ simulator เท่านั้น
- UI (review ไม่มีหัวข้อนี้ แต่ตรวจภาพเอง 1280×800 / 390×844, admin + staff, ที่ `G:\ITSC\_runs\shots\t13-gateway-hardening`):
  - การ์ด Gateway ในสถานะระบบคับ (ชื่อ "sim_gw" ตัดบรรทัด, ข้อความรหัสผ่าน 5 บรรทัด, ปุ่มล้นขอบบนมือถือ) → การ์ดกว้างเต็มแถว (ย้ายต่อจาก "การเขียนข้อมูล"), ตารางใช้ `table-stack` + data-label แบบเดียวกับหน้าอื่นบนมือถือ, เซลล์ไม่ตัดบรรทัดบนจอกว้าง, ปุ่ม "เลิกใช้ gateway" (แดง) แยกห่างจากปุ่มปกติ
  - หน้า centre แสดง MAC ไม่มี colon (`a4c1384167e1`) ต่างจากหน้าเซนเซอร์/รายละเอียด → ใช้ `formatMac` ทุกจุดที่แสดง (รวม confirm/toast) และแก้ test centre ให้ตรง

Checks (Sonnet รันเอง): lint ✓ · npm test ✓ (backend 477, frontend 583, simulator 15) · build frontend ✓ · Playwright 38/38 ✓

## ตรวจซ้ำ (Opus)
- ต้องแก้ 1–6 แก้ครบจริง (ตรวจ diff 8a9ab61): export เก็บบรรทัด backend/ผู้ใช้อื่น + เขียน backend ให้เองเมื่อมี MQTT_PASSWORD (test 4 ตัว), บล็อก TLS ไม่ซ้ำ, `reserved_name` ตอบ 400 + test, docs ค่าซ้ำ/aedes ถูกต้อง, ป้าย "gateway หลัก", MAC centre มี colon
- Opus แก้เพิ่ม: (1) ตาราง "Gateway ที่ได้ยินเซนเซอร์นี้" (หน้ารายละเอียดเซนเซอร์) บนมือถือหัวตาราง/วันที่เบียดกัน และหน้าตาต่างจากตาราง gateway ในหน้าสถานะระบบ → ใช้ `data-table table-stack` + data-label และแสดง "วันที่ (เมื่อสักครู่)" แบบเดียวกัน + unit test; (2) `infra/mosquitto/mosquitto.conf` ถูกแปลงเป็น CRLF ในรอบแก้ → คืนเป็น LF (ไฟล์อ่านโดย Mosquitto บน Linux)
- ภาพ 1280×800 / 390×844 admin+staff: `G:\ITSC\_runs\shots\t13-gateway-hardening\after` (ก่อน) และ `\final` (หลังแก้) — system/การยืนยัน/แสดงรหัสครั้งเดียว/sensor/sensors/centre/audit/rules/floorplan/dashboard ไม่มี page error; audit แสดง "สร้างรหัสผ่าน MQTT ของ gateway" ไม่มีรหัสผ่านหลุด; staff ไม่เห็นปุ่มจัดการ gateway
- ข้อสังเกต (ไม่ใช่ของงานนี้): แถวเซนเซอร์ในหน้า เซนเซอร์/centre ยังมีคำอธิบายซ้ำทุกแถวใต้ปุ่ม "ปิดใช้งานชั่วคราว/ลบเซนเซอร์" (มาจาก t12)
- Checks (Opus): lint ✓ · npm test ✓ (backend 477, frontend 584, simulator 15) · build ✓ · Playwright 38/38 ✓
FINAL: OK
