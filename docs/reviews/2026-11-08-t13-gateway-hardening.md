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
