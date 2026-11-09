# ITSC Temperature Monitoring — Design Spec

- **วันที่:** 2026-11-03
- **อ้างอิง:** แบบเสนอโครงงาน CE02 "ระบบตรวจสอบอุณหภูมิและแจ้งเตือนแบบเรียลไทม์สำหรับศูนย์บริการ ITSC" (23-10-69)
- **ข้อมูลประกอบ:** ต้นแบบ `temperature-app` (ใช้อ้างอิงเท่านั้น ไม่นำโค้ดมาใช้), โมเดล `ITSC Corner โมเดล 3D 360°.html`
- **สถานะ:** รอผู้ใช้ตรวจ spec

---

## 1. เป้าหมายและขอบเขต

### 1.1 เป้าหมาย
แทนที่การจดอุณหภูมิด้วยมือของเจ้าหน้าที่ ITSC Corner ด้วยระบบ IoT ที่
1. วัดอุณหภูมิอัตโนมัติด้วยเซนเซอร์จำนวนน้อยที่สุด
2. แสดงผลแบบเรียลไทม์บนเว็บ (อัปเดต ≤ 1 นาที) พร้อมผังห้อง 2D/3D
3. แจ้งเตือนผ่าน Telegram เมื่ออุณหภูมินอกเกณฑ์ 18–26 °C, อุปกรณ์หยุดส่งข้อมูล หรือแอร์มีแนวโน้มผิดปกติ
4. ติดตามเหตุการณ์จนซ่อมเสร็จ (แจ้งช่าง → ซ่อมแล้ว)
5. ระบบ**ไม่ควบคุม**แอร์ (เฝ้าดูและแจ้งเตือนเท่านั้น)

### 1.2 ขอบเขตเวอร์ชันแรก
| หัวข้อ | กำหนด |
|---|---|
| พื้นที่ติดตั้งจริง | ITSC Corner Co-Working Space (TLIC ชั้น 1) ขนาด 23.88 × 6.31 × 3.2 ม. ตามแปลน A-02 |
| แอร์ | 4-way ceiling cassette 4 ตัว อยู่บนแนวกึ่งกลางห้อง ระยะห่างเท่ากัน |
| เซนเซอร์ | Xiaomi Mijia LYWSD03MMC จำนวน 3 ตัว |
| Gateway | ESP32 + Tasmota (MI32 BLE driver) |
| หลายห้อง | รองรับในฐานข้อมูลและ UI (เพิ่มห้อง HQ ภายหลังผ่านหน้า admin) |
| ผู้ใช้ | admin / เจ้าหน้าที่ / ผู้เข้าชม |
| การใช้งาน | ผ่านเว็บเบราว์เซอร์เท่านั้น |

### 1.3 นอกขอบเขต
- การสั่งเปิด/ปิด/ปรับแอร์
- การบันทึกอุณหภูมิด้วยมือ (ยกเลิกทั้งหมด)
- การสั่งงานผ่าน Telegram (Telegram เป็นการแจ้งเตือนทางเดียว)
- Mobile app

### 1.4 การตัดสินใจที่ต่างจากเอกสารเสนอโครงงาน
| เอกสารเดิม | spec นี้ | เหตุผล |
|---|---|---|
| เจ้าหน้าที่ "เพิ่ม/แก้ไขข้อมูลอุณหภูมิ" (9.2.1.4) | ค่าจากเซนเซอร์แก้ไม่ได้ เจ้าหน้าที่ทำได้เฉพาะการรับทราบเหตุการณ์ ใส่หมายเหตุ และ export | ความน่าเชื่อถือของข้อมูล และเลิกจดมือแล้ว |
| แจ้งเตือนครั้งเดียว ไม่แจ้งซ้ำ (9.2.1.3 ข้อ 5) | ค่าเริ่มต้นยังแจ้งครั้งเดียว แต่ตั้งการแจ้งซ้ำได้ต่อกฎ (จำนวนครั้งและระยะห่าง) | ผู้ใช้ต้องการให้ตั้งค่าได้ |
| ความคลาดเคลื่อน ≤ 5% (9.1.4) | ≤ ±0.5 °C หลัง calibration (และยังรายงานเป็น % ได้) | % ของอุณหภูมิไม่มีความหมายทางมาตรวิทยา |
| mockup มีปุ่ม "แจ้งเตือน LINE" | ใช้ Telegram เท่านั้น | ตรงกับเนื้อหาเอกสาร |
| ผู้ใช้เก็บใน `auth-config.json` (ต้นแบบ) | เก็บในตาราง `users` | ตรงกับข้อ 9.2.1.5 |
| เวลาเปิด-ปิดศูนย์ชุดเดียวทุกวัน | ตั้งเวลาเปิด-ปิดแยกได้ทุกวันในสัปดาห์ (ตาราง `room_hours`) และการตั้งค่าเซนเซอร์อยู่ในหน้า "ตั้งค่าศูนย์" | ผู้ใช้ขอเพิ่ม (2026-11-03): เวลาเปิดศูนย์แต่ละวันไม่เท่ากัน |

---

## 2. สถาปัตยกรรม

### 2.1 ภาพรวม
```
LYWSD03MMC ×3 ──BLE──► ESP32 Tasmota (MI32) ──MQTT──► Mosquitto
                                                        │
┌──────────── backend (Node.js/Express, 1 container) ───┴───────────┐
│ ingest → calibration → storage ──► realtime (Socket.IO)            │
│                          │                                         │
│                          └─► analysis (ทุก 1 นาที) ─► incidents ─► notifier (Telegram)
│ floorplan · auth · reports · api (REST)                             │
└────────────────────────────────────────────────────────────────────┘
          ▲ HTTPS (Nginx reverse proxy)
React/Vite SPA
```

### 2.2 แนวทาง: Modular monolith
Backend เป็น process เดียว (เพราะ SQLite เหมาะกับผู้เขียนคนเดียว) แบ่งเป็นโมดูลที่สื่อสารกันผ่าน event bus ภายใน process เท่านั้น ห้ามเรียกฐานข้อมูลของโมดูลอื่นโดยตรง

| โมดูล | หน้าที่ | input → output |
|---|---|---|
| `ingest` | subscribe MQTT, แปลง payload Tasmota เป็น `Reading`, ตรวจและกรองชื่อ/ค่า, ลงทะเบียน MAC ใหม่เป็นสถานะ "ยังไม่ผูก", ติดตาม LWT ของ gateway | MQTT → `reading.received`, `gateway.status` |
| `calibration` | ใช้ offset ต่อเซนเซอร์ (ไม่มี = 0), จัดการ calibration session | `reading.received` → `reading.corrected` |
| `storage` | เขียน raw แบบ batch, aggregate รายนาที, retention, CSV snapshot, backup ทุกคืน | `reading.corrected` → DB, `minute.closed` |
| `analysis` | IDW หาค่าประมาณที่ตำแหน่งแอร์, ประเมินกฎทั้งหมด | `minute.closed` → `rule.triggered` / `rule.cleared` |
| `incidents` | state machine ของเหตุการณ์, กันเปิดเหตุการณ์ซ้ำ, ตั้งเวลาแจ้งซ้ำ | `rule.*`, การกดของผู้ใช้ → `incident.*` |
| `notifier` | คิว Telegram, จำกัดอัตราส่ง, retry | `incident.*` → Telegram Bot API |
| `floorplan` | ห้อง, ไฟล์ผัง 2D/3D, พิกัดแอร์/เซนเซอร์ | REST |
| `auth` | login, session, RBAC, audit log | REST middleware |
| `reports` | query ประวัติ, export PDF/CSV | REST |
| `api` / `realtime` | REST routes, Socket.IO broadcast | — |

### 2.3 Repository
```
itsc-temperature/
├── backend/        Node.js 22 + Express 5, better-sqlite3, mqtt, socket.io, zod, bcrypt, pdfmake
│   ├── src/modules/<module>/   (index.js, service.js, routes.js, *.test.js)
│   ├── src/core/              (event bus, config, db, logger)
│   └── migrations/            (NNN_name.sql)
├── frontend/       React 19 + Vite, Tailwind, Recharts, three.js (@react-three/fiber)
├── simulator/      ส่ง payload รูปแบบ Tasmota จริง + scenario (แอร์เสีย, offline, แบตต่ำ)
├── infra/          docker-compose.yml, mosquitto/, nginx/, .env.example
└── docs/           specs, plans, คู่มือติดตั้ง Tasmota/เซนเซอร์
```
ใช้ git ตั้งแต่วันแรก และมี test อัตโนมัติ (ต้นแบบไม่มีทั้งสองอย่าง)

### 2.4 Deploy
- docker-compose บน server ของ ITSC: `mosquitto`, `backend`, `nginx`
- Volume: `data/` (SQLite, snapshots, uploads, backups)
- HTTPS ด้วย cert ของ ITSC ที่ Nginx และ backend ฟังเฉพาะเครือข่ายภายใน
- ตั้งค่าทั้งหมดผ่าน `.env` (เช่น MQTT credentials, Telegram token, session secret, base URL)

---

## 3. ข้อมูลจากอุปกรณ์

### 3.1 Tasmota
- `TelePeriod 60` และ BLE ส่งค่าตามรอบที่ Tasmota รายงาน
- Topic: `tele/<gateway>/SENSOR` และ `tele/<gateway>/LWT`
- ตัวอย่าง payload (จากต้นแบบ):
  ```json
  {"Time":"2026-07-30T10:00:00","MI_A4C1384167E1":{"mac":"a4c1384167e1","Temperature":24.7,"Humidity":55.1,"Battery":88,"RSSI":-71}}
  ```
- **Parser:** วนทุก key ที่เป็น object และมี `Temperature` → `Reading { mac, gateway, ts, temp_raw, humidity, battery, rssi }`
  - MAC เป็นตัวระบุหลัก (normalize เป็นตัวพิมพ์เล็ก ไม่มี `:`) ส่วนชื่อที่แสดงมาจาก `sensors.name` ไม่ใช้ key ของ payload
  - ปฏิเสธค่าที่ไม่ใช่ตัวเลข หรืออยู่นอก −10…60 °C (ช่วงวัดตามเอกสาร 9.1.1 พร้อมเผื่อ) โดย log และนับจำนวนไว้
- **ความเสี่ยง:** LYWSD03MMC ที่ใช้ firmware โรงงานเข้ารหัสข้อมูล ต้องใช้ bind key หรือแฟลช pvvx/ATC และต้องบันทึกวิธีที่ใช้ไว้ใน `docs/`

### 3.2 MQTT security
Mosquitto ปิด anonymous ใช้ user แยกสำหรับ gateway และ backend และมี ACL ให้ gateway publish ได้เฉพาะ `tele/<ตัวเอง>/#` กับ `stat/<ตัวเอง>/#` (คำตอบของ Tasmota ต่อคำสั่ง; t14) และ subscribe `cmnd/<ตัวเอง>/#`; backend subscribe `tele/#`, `stat/#` และ publish `cmnd/<gateway>/<Command>`

---

## 4. ฐานข้อมูล (SQLite, WAL mode)

### 4.1 อุปกรณ์และผัง
| ตาราง | คอลัมน์หลัก |
|---|---|
| `room_archive_sensors` | room_id, sensor_id (PK ทั้งคู่; migration 008), until_ts (migration 009 — เวลาที่เซนเซอร์ออกจากศูนย์) — เซนเซอร์ที่อยู่ในศูนย์ตอนถูกลบ เพื่อให้รายงานย้อนหลังของศูนย์ที่ลบยังหาเซนเซอร์เจอ (สะสมทุกครั้งที่ลบ ไม่ล้างของรอบก่อน; รายงานใช้ข้อมูลของแต่ละเซนเซอร์ถึง until_ts) |
| `rooms` | id, name, site, width_m, depth_m, height_m, plan2d_path, model3d_path (nullable), archived_at (epoch ms, NULL = ใช้งานอยู่; migration 007) |
| `room_hours` | room_id, weekday (1=จันทร์ … 7=อาทิตย์), open_time, close_time — เวลาเปิด-ปิดแยกรายวัน วันที่ไม่มีแถว = ปิด |
| `ac_units` | id, room_id, code, name, x_m, y_m, active |
| `gateways` | id, topic (unique), name, online, last_seen, deleted_at (epoch ms, NULL = ใช้งานอยู่; migration 010 ชื่อ `retired_at`, เปลี่ยนชื่อใน 012) — ลบแล้วเรียกคืนไม่ได้: topic ถูกเปลี่ยนเป็น `<topic>~deleted~<id>` เพื่อให้ topic เดิมกลับมาเป็น gateway ใหม่ได้ |
| `sensors` | id, mac (unique), name, room_id (nullable), x_m, y_m, gateway_id, offset_c (default 0), calibrated_at, state (`unassigned`/`active`/`disabled`), registered (migration 005), deleted_at (epoch ms, NULL = ใช้งานอยู่; migration 010) |

### 4.2 ข้อมูลอุณหภูมิ
| ตาราง | คอลัมน์ | เก็บนาน |
|---|---|---|
| `readings_raw` | ts, sensor_id, temp_raw, temp, humidity, battery, rssi | 30 วัน |
| `readings_1m` | ts_min, sensor_id, avg, min, max, avg_humidity, samples | 365 วัน |
| `ac_estimates_1m` | ts_min, ac_id, est_temp, confidence (0–1) | 365 วัน |

index: `(sensor_id, ts)`, `(ts)`, unique `(sensor_id, ts_min)`, unique `(ac_id, ts_min)`

### 4.3 กฎ เหตุการณ์ และ calibration
| ตาราง | คอลัมน์หลัก |
|---|---|
| `alert_rules` | rule_key, enabled, params (JSON), repeat_max, repeat_interval_min |
| `incidents` | id, type, target_kind, target_id, state, opened_at, closed_at, trigger_value, notify_count, last_notified_at |
| `incident_events` | id, incident_id, at, actor_user_id (nullable = ระบบ), action, note (เพิ่มได้อย่างเดียว) |
| `calibration_sessions` | id, sensor_id, started_by, started_at, status (`open`/`applied`/`discarded`), result_offset, result_error |
| `calibration_points` | id, session_id, at, reference_temp, sensor_temp |

### 4.4 ผู้ใช้และระบบ
| ตาราง | คอลัมน์หลัก |
|---|---|
| `users` | id, username (unique), display_name, password_hash (bcrypt), role, active, failed_logins, locked_until |
| `sessions` | id (random 256-bit), user_id, created_at, expires_at |
| `audit_log` | id, at, user_id, ip, action, detail (JSON) |
| `settings` | key, value (JSON) เช่น temp_min=18, temp_max=26, telegram_chat_id, snapshot_interval_s=300, snapshot_max_files=2000 |

### 4.5 หลักการ
- ไม่มี endpoint ไหนแก้หรือลบ `readings_*` ได้
- ทุก query ต้องมีช่วงเวลาหรือ LIMIT กำกับ และถ้าช่วงเวลาเกิน 1 วันให้ใช้ `readings_1m`
- เปลี่ยน schema ผ่าน migration ที่มีเลขลำดับเท่านั้น
- ค่าเกณฑ์อยู่ใน `settings` ที่เดียว และ frontend อ่านผ่าน `GET /api/settings/public`

---

## 5. การไหลของข้อมูลและการวิเคราะห์

### 5.1 ทุก reading
1. `ingest` → `Reading`
2. `calibration`: `temp = temp_raw + offset_c`
3. `storage` เขียน batch (flush ทุก 1 วินาทีหรือทุก 100 แถว)
4. `realtime` broadcast `reading:new` (ข้อมูลล่าสุดของเซนเซอร์นั้น)
5. ถ้า MAC ยังไม่รู้จัก → สร้าง `sensors` สถานะ `unassigned` และแจ้ง admin บน UI (ยังไม่เข้ากฎ)

### 5.2 ทุก 1 นาที (`minute.closed`)
1. aggregate `readings_1m`
2. คำนวณ IDW ต่อห้องที่ตำแหน่งแอร์แต่ละตัว
   - `est = Σ(wᵢ·Tᵢ)/Σwᵢ`, `wᵢ = 1/dᵢ^p` โดย p = 2 (ตั้งค่าได้) และใช้เฉพาะเซนเซอร์ที่ online
   - ถ้า dᵢ < 0.3 ม. ใช้ค่าเซนเซอร์นั้นตรง ๆ
   - `confidence = clamp(1 − d_min / 6 ม., 0, 1)`
   - เขียนลง `ac_estimates_1m`
3. ประเมินกฎทั้งหมดที่ enabled
4. ทุก 300 วินาที: เขียน CSV snapshot และถ้าเกิน 2,000 ไฟล์ให้ลบไฟล์เก่าสุด

### 5.3 กฎแจ้งเตือน (ทุกกฎเปิด/ปิดและปรับพารามิเตอร์ได้ในหน้า admin)
| rule_key | เป้าหมาย | เงื่อนไขเริ่มต้น | หายเมื่อ |
|---|---|---|---|
| `temp_out_of_range` | เซนเซอร์ | `avg` นอก [temp_min, temp_max] ติดต่อกัน ≥ 3 นาที | อยู่ในเกณฑ์ติดต่อกัน ≥ 3 นาที |
| `sensor_offline` | เซนเซอร์ | ไม่มีข้อมูล > 180 วินาที (ต่อเนื่อง — `after_s` คือช่วง grace ของกฎนี้) | มีข้อมูลใหม่ |
| `gateway_offline` | gateway | (LWT = `Offline` หรือไม่มีข้อความ > `after_s` 180 วินาที) **ต่อเนื่องไม่ขาดอย่างน้อย `grace_s` = 120 วินาที** | LWT = `Online` และมีข้อความ |
| `low_battery` | เซนเซอร์ | battery < 20% | battery ≥ 25% |
| `ac_zone_hotter` (A) | แอร์ | `est − median(est ของแอร์อื่นในห้อง)` ≥ 1.5 °C นาน ≥ 30 นาที ในเวลาเปิดศูนย์ | < 1.0 °C นาน 10 นาที |
| `ac_baseline_dev` (B) | แอร์ | `est − baseline` ≥ 2.0 °C นาน ≥ 30 นาที โดย baseline = ค่าเฉลี่ยของ ±15 นาทีรอบเวลาเดียวกันใน 7 วันก่อน (ต้องมีข้อมูล ≥ 3 วัน มิฉะนั้นไม่ประเมิน) | < 1.0 °C นาน 10 นาที |
| `ac_slow_cooldown` (C) | แอร์ | ที่ open_time + 60 นาที `est` > temp_max ขณะที่ค่ากลางของแอร์อื่น ≤ temp_max | ประเมินวันละครั้ง (ปิดอัตโนมัติเมื่อ est ≤ temp_max) |

**ข้อจำกัด:** มีเซนเซอร์ 3 ตัวต่อแอร์ 4 ตัว กฎ A/B/C จึงใช้เฉพาะแอร์ที่ `confidence` ≥ 0.3 (ตั้งค่าได้) ข้อความแจ้งเตือนต้องระบุความมั่นใจ และถ้าแอร์ข้างเคียงถูก trigger พร้อมกันให้รวมเป็นเหตุการณ์เดียวว่า "โซนแอร์ X–Y น่าสงสัย"

**ป้องกันอุปกรณ์หลุดสลับ (flap protection, t21 — เฉพาะ `gateway_offline` และ `sensor_offline`)** เกิดจากเหตุจริง: gateway หลุด/ต่อใหม่ราววินาทีละครั้งนาน 8 นาที ทำให้เปิดเหตุการณ์ ~340 อัน และคิว Telegram ~500 ข้อความ
1. **Grace:** เปิดเหตุการณ์ก็ต่อเมื่ออุปกรณ์ออฟไลน์ *ต่อเนื่อง* ครบ `grace_s` (gateway; ค่าเริ่มต้น 120 วินาที) — LWT `Offline` แล้ว `Online` ภายในเวลานี้ไม่สร้างอะไรเลย (rules engine เก็บ `since` ใน `rule_state` และตั้งตัวจับเวลาให้ตรวจซ้ำเมื่อครบ grace) เซนเซอร์ใช้ `after_s` เป็น grace อยู่แล้ว (ความเงียบนับจากข้อมูลล่าสุด)
2. **เปิดเหตุการณ์เดิมซ้ำ:** ถ้าเป้าหมายเดียวกันหลุดอีก (ผ่าน grace อีกรอบ) ภายใน `reopen_within_min` (10 นาที; 0 = ปิด) หลังเหตุการณ์ล่าสุด `auto_resolved` → เปลี่ยนกลับเป็น `open` (ไม่ใช่เหตุการณ์ใหม่) บันทึก timeline `reopened` (“หลุดอีกครั้ง”) และเพิ่ม `detail.flaps` (แสดงที่หน้ารายละเอียดเป็น “หลุดซ้ำ N ครั้ง”) เหตุการณ์ที่คนปิด (`resolved`) ไม่ถูกเปิดซ้ำ
3. **Telegram จำกัดต่อเป้าหมาย:** ข้อความของเหตุการณ์ออฟไลน์ (opened / reopened / recovered) ส่งได้ไม่เกิน 1 ข้อความต่อเป้าหมายต่อ `notify_window_min` (10 นาที; 0 = ไม่จำกัด) ที่เหลือในช่วงนั้นถูกพักไว้และรวมเป็น *ข้อความเดียว* เมื่อครบช่วง (ถ้าพักไว้ข้อความเดียวส่งข้อความนั้น ไม่งั้นส่งสรุป “Gateway lab หลุด/กลับมา 12 ครั้งใน 10 นาที (ล่าสุด: ออนไลน์)”) การแจ้งซ้ำ (`reminder`) ใช้ `repeat_max`/`repeat_interval_min` ของกฎเอง ไม่ถูกจำกัด ตัวพักข้อความอยู่ในหน่วยความจำ (รีสตาร์ตแล้วข้อความที่พักอยู่หายไป ประวัติยังอยู่ในเหตุการณ์) และคิวส่งเก็บข้อความที่ยังไม่ส่งได้ไม่เกิน 20 ต่อเหตุการณ์ (ตัดอันเก่าสุดทิ้ง)
4. **ข้อความ:** แทน “ค่า: 0 วินาที” ด้วย “ออฟไลน์มาแล้ว 3 นาที” / ตอนกลับมา “กลับมาออนไลน์หลังหลุด 3 นาที”; ไม่แสดงบรรทัด “ห้อง” ถ้าไม่ทราบศูนย์ gateway แสดง “Gateway: ชื่อ (topic)”; หน้ารายละเอียดเหตุการณ์ใช้ข้อความ/รูปแบบเดียวกัน (gateway ไม่มีช่อง “ศูนย์”)
พารามิเตอร์ใหม่ (`grace_s` 0–3600, `reopen_within_min` 0–1440, `notify_window_min` 0–1440, ค่าเริ่มต้นมาจาก migration 016) แก้ได้ในหน้า “กฎแจ้งเตือน” (admin) ตรวจด้วย zod และเขียน audit `rules.update` พร้อมค่าที่เปลี่ยน; simulator มีตัวเลือก `--flap-ms <ms>` สำหรับทดสอบ gateway ที่หลุดสลับ

### 5.4 State machine ของเหตุการณ์
1 คู่ (type, target) มีเหตุการณ์ที่ยังไม่ปิดได้ครั้งละ 1 รายการ

```
            rule.triggered
   (none) ─────────────────► OPEN ──notify #1──►
                              │  ├─ repeat: ทุก repeat_interval_min จนครบ repeat_max (ค่าเริ่มต้น 0)
                              │  ├─ rule.cleared ──► AUTO_RESOLVED (ส่ง "กลับสู่ปกติ" 1 ครั้ง)
                              │  └─ ผู้ใช้กด "แจ้งช่าง" ──► TECHNICIAN_REQUESTED
                              ▼
                   TECHNICIAN_REQUESTED  (เงียบ: ไม่แจ้งซ้ำ ไม่ปิดเองแม้ค่ากลับปกติ)
                              │  ผู้ใช้กด "ซ่อมแล้ว"
                              ▼
                           RESOLVED ──► เฝ้าดูตามปกติ (ถ้าผิดปกติอีก = เหตุการณ์ใหม่)
```
- ทุก transition บันทึกใน `incident_events` (actor, note)
- เมื่อกด "ซ่อมแล้ว" แต่เงื่อนไขยังเป็นจริง ระบบเปิดเหตุการณ์ใหม่ในรอบประเมินถัดไป
- ผู้ที่กดปุ่มได้คือเจ้าหน้าที่และ admin

### 5.5 Telegram
- ส่งเข้า group เดียว (`settings.telegram_chat_id`) และ token อยู่ใน `.env`
- รูปแบบข้อความ: ประเภทเหตุการณ์, วันที่, เวลา, ชื่อเซนเซอร์/แอร์, ห้อง, ค่า, สถานะ, ความมั่นใจ (เฉพาะกฎแอร์), ลิงก์ `https://<base>/incidents/<id>`
- คิว: ส่งไม่เกิน 1 ข้อความต่อวินาที และไม่เกิน 20 ข้อความต่อนาทีต่อกลุ่ม ถ้าเจอ 429 หรือ 5xx ให้ retry แบบ exponential backoff (สูงสุด 10 นาที) ข้อความไม่หายเมื่อ restart เพราะคิวเก็บใน DB
- หน้า admin มีปุ่ม "ส่งข้อความทดสอบ"

---

## 6. Calibration
1. admin เลือกเซนเซอร์ แล้วเปิด session
2. วาง reference thermometer ให้ชิดเซนเซอร์ และบันทึกค่า reference หลายจุด (≥ 5 จุด ห่างกัน ≥ 5 นาที) ระบบจับคู่กับค่าเฉลี่ย raw ของเซนเซอร์ ±1 นาทีรอบเวลาบันทึก
3. ระบบแสดงความคลาดเคลื่อนเฉลี่ย, SD และ offset ที่แนะนำ (= −mean error) ซึ่งเป็นขั้นหาค่าคลาดเคลื่อนตาม VIM [7]
4. admin กด "นำไปใช้" เพื่อตั้ง `offset_c` (ขั้น adjustment) หรือ "ยกเลิก"
5. **กดข้ามได้:** เซนเซอร์ใช้งานได้ทันทีด้วย offset = 0
6. ค่า raw เก็บไว้เสมอ ทำให้คำนวณย้อนหลังได้

หน้าเดียวกันใช้เปรียบเทียบเซนเซอร์หลายยี่ห้อได้ (เอกสาร 10.4.1) โดยแสดงกราฟ raw ของเซนเซอร์ที่วางชิดกันเทียบกับ reference

---

## 7. ผังห้อง 2D/3D
- **เพิ่มห้อง (admin):** ใส่ชื่อ, ขนาด (ม.) และเวลาเปิด-ปิด
  - ผัง 2D: อัปโหลด PNG/JPG (≤ 10 MB) หรือไม่อัปก็ได้ ซึ่งระบบจะวาดสี่เหลี่ยมตามขนาดห้องให้
  - 3D: อัปโหลด `.glb` (≤ 30 MB, ไม่บังคับ) หรือไฟล์ three.js `.html` ซึ่ง **แปลงเป็น `.glb` ในเบราว์เซอร์ของ admin** ก่อนอัปโหลด (เซิร์ฟเวอร์รับ/เก็บ/แจกเฉพาะ `.glb` ไม่เคยเห็น `.html`)
  - admin ลบรูปผัง 2D และโมเดล 3D ได้ (`DELETE /api/rooms/:id/plan2d|model3d`, ถามยืนยัน, บันทึก audit) ข้อความผิดพลาดจากการอัปโหลดเป็นภาษาไทยและตรวจชนิด/ขนาดฝั่งเบราว์เซอร์ก่อนส่ง
- **วางตำแหน่ง:** คลิกหรือลากบนผัง 2D เพื่อวางแอร์และเซนเซอร์ ระบบเก็บพิกัดเป็นเมตร (x จากซ้าย, y จากบน) ทำให้ 2D และ 3D ใช้พิกัดชุดเดียวกัน
- **มุมมอง 3D:**
  - ถ้ามี `.glb` ใช้ไฟล์นั้น admin ปรับ ขนาด/หมุน (องศา)/เลื่อน X,Y (ม.) ด้วยช่องตัวเลข เป็น **ฉบับร่าง** เห็นผลในภาพ 3D ทันที และเขียนลงเซิร์ฟเวอร์เมื่อกด "บันทึก" เท่านั้น (`PATCH /api/rooms/:id` ฟิลด์ `model3d_scale/_rotation_y/_offset_x/_offset_y/_offset_z`; `offset_y` = ยก/ลดความสูง) หลังอัปโหลดระบบตั้งค่าเลื่อนให้มุม min x/z ของโมเดลอยู่ที่ 0,0 และ min y อยู่บนพื้น (คำนวณตาม scale/หมุนปัจจุบัน) ปุ่ม "จัดให้อยู่มุม 0,0 อีกครั้ง" คำนวณใหม่เป็นฉบับร่าง; อัปโหลดทับโมเดลที่ผู้ใช้ปรับเองและยังไม่บันทึกต้อง confirm ก่อน; อัปโหลดทับ = 1 ขั้นตอน undo; ไฟล์ .html ที่ใช้รูปจากภายนอกแจ้งชัดว่า "ไฟล์ใช้รูปจากภายนอก — ใส่รูปไว้ในไฟล์หรือใช้ .glb"
  - **แปลง `.html` → `.glb` (ฝั่งเบราว์เซอร์):** รันไฟล์ใน `<iframe sandbox="allow-scripts">` ที่ซ่อนไว้ (ไม่มี allow-same-origin/top-navigation/popups/forms) โดยต่อ script ท้าย `<body>` เพื่อหาตัวแปร `scene` (three.js `Scene`) ตัด Light/Camera/Helper/Sprite แล้วส่ง `scene.toJSON()` กลับผ่าน `postMessage` (parent รับเฉพาะ `event.source` เป็น iframe นั้น, timeout 20 วินาที) จากนั้น `ObjectLoader` + `GLTFExporter` (binary) ในหน้าเว็บ ตรวจ ≤ 30 MB แล้วอัปโหลด ต้องต่ออินเทอร์เน็ตถ้าไฟล์โหลด three.js จาก CDN
  - ถ้าไม่มี สร้างอัตโนมัติจาก 2D: พื้น + ผนังโปร่ง + กล่องแอร์ที่เพดาน + จุดเซนเซอร์
- **ชนิดแอร์ (AC kinds, แสดงผลอย่างเดียว — ไม่กระทบค่าประมาณ IDW หรือกฎแอร์):** `ac_units.kind` = `cassette` (ฝังเพดาน, ค่าเริ่มต้น, แอร์เดิมทั้งหมด) หรือ `wall` (ติดผนัง) (migration `006_ac_kind.sql`)
  - แอร์ติดผนังมี `facing_deg` (ทิศที่ลมเป่าเข้าห้อง เป็นองศาในพิกัดผัง: 0 = +x ขวา, 90 = +y ลงในผัง, 180 = −x, 270 = −y) และ `mount_height_m` (ความสูงจากพื้น ค่าเริ่มต้น 2.2, ช่วง 0.3 ถึงความสูงห้อง และ ≤ 6) ส่วน cassette ทั้งสองเป็น `NULL`
  - server ตรวจ (zod + repo): `kind` เป็น enum, `facing_deg` 0..360, แอร์ผนังต้องอยู่ชิดผนัง (x หรือ y ห่างจาก 0/กว้าง/0/ลึก ≤ 0.05 ม. แล้วดึงพิกัดเข้าผนังพอดี) ไม่ผ่านตอบ 400 `ac_wall_required` / `invalid_mount_height`; ไม่ส่ง `facing_deg` = คำนวณจากผนังที่ติด (ตั้งฉาก เข้าห้อง); เปลี่ยนกลับเป็น cassette ล้างทั้งสองฟิลด์ ทุกการเปลี่ยนบันทึก audit เดิม (`devices.ac.create|update`) และ API (`/api/rooms/:id/ac-units`, `/api/ac-units/:id/stats`) คืนฟิลด์ใหม่
  - editor (admin, ฉบับร่าง): เลือก ชนิด ตอนวางแอร์และในแผงแก้ไข; ตอนวาง/ลากแอร์ผนัง ระบบดึงเข้าผนังที่ใกล้ที่สุด (ฟังก์ชันบริสุทธิ์ `snapToWall`) และตั้ง `facing_deg` ตั้งฉากเข้าห้อง; ช่อง "ความสูงจากพื้น (ม.)" แสดงเฉพาะแอร์ผนัง; staff/viewer ดูอย่างเดียว
  - แสดงผล: 2D cassette = สี่เหลี่ยมเดิม, wall = แท่งยาวบางชิดผนัง + ลูกศรทิศทางลม (คงป้าย ~X °C และสีสถานะ); 3D (ฉาก builtin, `.glb`, ฉากอัตโนมัติ) wall = กล่องแบน ≈ 0.9 × 0.3 × 0.2 ม. บนผนังที่ `mount_height_m` หันเข้าห้อง, cassette เหมือนเดิม; แผงรายละเอียดแอร์และการ์ดมือถือแสดง "ชนิด: ฝังเพดาน / ติดผนัง" (+ ความสูงสำหรับผนัง)
- **Heatmap:** IDW บน grid 0.25 ม. ไล่สีน้ำเงิน → เขียว → เหลือง → ส้ม ตามเกณฑ์ และจุดที่นอกเกณฑ์จะกะพริบ
- **ห้องแรก (seed):** Co-Working 23.88 × 6.31 × 3.2 ม. แอร์ 4 ตัวที่ x = 2.985, 8.955, 14.925, 20.895 ม., y = 3.155 ม. ฉาก 3D เริ่มต้นแปลงจากโมเดล three.js ที่ผู้ใช้ให้มา ส่วนตำแหน่งเซนเซอร์ 3 ตัวให้ admin วางเองหลังติดตั้ง

---

### 7.1 ลบศูนย์ (archive) — กู้คืนไม่ได้ (ตัดสินใจ 2026-11-08, ทำใน t11-archive-centre; ตัดระบบกู้คืนออกใน t16-remove-centre-restore)

"ลบศูนย์" เป็น soft delete เท่านั้น — ไม่ DELETE แถวใด ประวัติทั้งหมดอยู่ครบ
  - `rooms.archived_at` (epoch ms) ตั้งเมื่อลบ, NULL = ใช้งาน `GET /api/rooms` คืนเฉพาะศูนย์ที่ใช้งาน; ไม่มี `?archived=1` และไม่มีรายการศูนย์ที่ลบแล้ว (t16); `GET /api/rooms/:id` ยังคืนศูนย์ที่ลบแล้ว (มี `archived_at`) เพื่อให้ลิงก์เก่า/ประวัติเปิดได้
  - admin เท่านั้น (staff/viewer ตอบ 403, ไม่ login 401): `GET /api/rooms/:id/archive-preview` → `{ sensors, acUnits, openIncidents }` สำหรับหน้าต่างยืนยัน; `POST /api/rooms/:id/archive` — บันทึก audit `devices.room.archive` ศูนย์ไม่มี = 404 `not_found`, ลบซ้ำ = 409 `already_archived`; **ไม่มี `POST /api/rooms/:id/restore`** (ตอบ 404) ระบบกู้คืนศูนย์ถูกนำออก (audit `devices.room.restore` ของเก่ายังแสดงชื่อได้)
  - ตอนลบ (transaction เดียว): ปิดเหตุการณ์ที่ยัง `open`/`technician_requested` ของศูนย์นั้นเป็น `resolved` ด้วย note `ศูนย์ถูกลบ` ผ่านเส้นทางปิดเหตุการณ์เดิม (timeline มี event, **ไม่ส่ง `incident.notify` จึงไม่มี Telegram**) → เซนเซอร์ของศูนย์ `room_id = NULL`, ล้างพิกัด, `state = unassigned` (คง `disabled` ถ้าปิดอยู่; offset/calibration และ readings อยู่ครบ) → ตั้ง `archived_at` แอร์ ไฟล์ผัง และเวลาเปิด-ปิดยังผูกกับศูนย์ที่ลบ
  - ลบแล้วกู้คืนไม่ได้ผ่าน UI/API (คอลัมน์ `archived_at` และข้อมูลทั้งหมดยังอยู่ในฐานข้อมูล)
  - ศูนย์ที่ลบแล้วถูกข้ามโดย rules engine (กฎแอร์และกฎเซนเซอร์), estimator, ตัวเลือกศูนย์ทุกหน้า (ภาพรวม ผังห้อง ประวัติ รายงาน); แก้ศูนย์/เพิ่ม-แก้-ลบแอร์/แก้เวลา/อัปโหลด-ลบไฟล์ผัง/ผูกเซนเซอร์เข้าศูนย์ที่ลบ = 409 `room_archived` (อ่านได้ตามปกติ) รายงาน `summary.pdf` และ `readings.csv` ของศูนย์ที่ลบใช้รายชื่อเซนเซอร์จาก `room_archive_sensors` (ข้อมูลของแต่ละเซนเซอร์ถึงเวลาที่ออกจากศูนย์ `until_ts`) และเหตุการณ์จับด้วย `detail.roomId`; หน้าศูนย์ที่ลบ (เปิดจากลิงก์เดิม) มีลิงก์ “เหตุการณ์ของศูนย์นี้” เท่านั้น เหตุการณ์/รายงานเก่าของศูนย์ที่ลบยังเปิดได้ (เหตุการณ์ใช้ `detail.roomId` เป็น fallback เมื่อเซนเซอร์ถูกปลดแล้ว) และแสดงชื่อศูนย์ + “(ลบแล้ว)”
  - UI: หน้าศูนย์ (admin) หัวข้อ “ลบศูนย์” → หน้าต่างแสดงจำนวนเซนเซอร์/แอร์/เหตุการณ์ที่เปิดอยู่ และข้อความ “ลบแล้วกู้คืนไม่ได้ (ประวัติและรายงานเดิมยังดูได้)” ต้องพิมพ์ชื่อศูนย์ตรงตัวถึงจะกดยืนยันได้ → ไป `/admin/rooms` พร้อมข้อความ “ลบศูนย์แล้ว”; หน้า `/admin/rooms` **ไม่มี** กล่อง “ศูนย์ที่ลบแล้ว” และไม่มีปุ่มกู้คืน; ถ้าศูนย์ที่เลือกอยู่ถูกลบ หน้าต่าง ๆ ถอยไปศูนย์แรกที่เหลือ หรือสถานะว่างถ้าไม่เหลือ

### 7.2 วงจรชีวิตเซนเซอร์/แอร์/gateway: ปิดชั่วคราว vs ลบ, ปิดเหตุการณ์ค้างอัตโนมัติ, ลบ gateway (ตัดสินใจ 2026-11-08, ทำใน t12-sensor-lifecycle; “เลิกใช้/กลับมาใช้” ถูกแทนด้วย “ลบ gateway” ใน t17-system-status)

ปัญหาเดิม: ปิดเซนเซอร์/แอร์ หรือถอดเซนเซอร์ออกจากศูนย์แล้ว เหตุการณ์ที่เปิดอยู่ไม่มีวันปิด (rules engine ประเมินเฉพาะเซนเซอร์ `active`/แอร์ `active`) และ Telegram ส่งเตือนซ้ำไม่หยุด; gateway เก่าลบไม่ได้และ `gateway_offline` ค้างตลอด
  - **ปิดใช้งานชั่วคราว** (`PATCH /api/sensors/:id {state:'disabled'}`): คง `room_id` + x/y; ผังแสดงสีเทา “ปิดใช้” (`GET /api/readings/latest?roomId=&includeDisabled=1` คืนเซนเซอร์ที่ปิดโดยไม่มีค่า; ค่าเริ่มต้นยังตัดออกจาก dashboard/summary/week); ingest, estimator, heatmap ข้ามเซนเซอร์ `disabled` อยู่แล้ว **เปิดใช้งาน** คืน `active` (หรือ `unassigned` ถ้าไม่มีศูนย์) ตำแหน่งเดิม
  - **ลบเซนเซอร์** (`DELETE /api/sensors/:id`, admin เท่านั้น → `{ mode: 'hard'|'soft', closedIncidents }`, audit `devices.sensor.delete`; ทุก audit ที่ปิดเหตุการณ์อัตโนมัติเก็บ `closedIncidents` เป็น **array ของ id เหตุการณ์ที่ถูกปิด**): ลบแถวจริง (`hard`) เมื่อ admin เป็นคนเพิ่ม (`registered=1`) **และไม่เคยถูก gateway ได้ยิน (`gateway_id IS NULL`)** และไม่มีข้อมูลเลย (ไม่มี readings_raw/readings_1m/incidents/calibration_sessions/room_archive_sensors) นอกนั้น soft delete: `deleted_at = now`, `state='unassigned'`, ล้าง x/y แต่ **คง `room_id`** เพื่อให้เหตุการณ์/รายงานเก่ายังผูกกับศูนย์; MAC ที่ gateway เคยได้ยิน (`registered=0` หรือมี `gateway_id`) soft delete เสมอ (เช่น เซนเซอร์ที่ปิดใช้งานตั้งแต่แรก ไม่มี readings แต่ gateway ยังได้ยินอยู่) เพื่อไม่ให้ถูกพบซ้ำเป็น “พบเซนเซอร์ใหม่จาก gateway”; `calibration` เริ่มรอบกับเซนเซอร์ที่ลบแล้ว = `not_found` จึงไม่ถูกพบซ้ำ ทุก query ที่แสดง/ประเมินเซนเซอร์กรอง `deleted_at IS NULL` (`listSensors`, readings, rules, snapshot, roomCounts) `includeDeleted` ใช้เฉพาะรายงาน; เหตุการณ์/รายงาน/CSV แสดงชื่อ “<ชื่อ> (ลบแล้ว)” (รายงานแสดงเซนเซอร์ที่ลบเฉพาะที่มีข้อมูลในช่วงนั้น)
  - ingest: เซนเซอร์ที่ลบแล้ว (`ensureSensor` พบแถวเดิม) ถูกข้ามก่อน emit `reading.corrected` และไม่ถูกสร้างใหม่; `POST /api/sensors` ด้วย MAC ที่ลบแล้ว → กู้แถวเดิม (ล้าง `deleted_at`, ชื่อ/ศูนย์ใหม่, `state` ตามศูนย์, ยังไม่มีพิกัด) ตอบ 201 และ audit `devices.sensor.restore` แทน `mac_taken`; `rawWriter` ทิ้งเฉพาะแถวของเซนเซอร์ที่ถูกลบจริงระหว่างรอเขียน (FK) ไม่ให้คิวค้าง
  - **ปิดเหตุการณ์ค้างอัตโนมัติ** (`devices/lifecycle.js` → `incidents.closeForTarget`): เมื่อปิดใช้งาน/ลบเซนเซอร์, ย้ายออกจากศูนย์ (`roomId` เปลี่ยนเป็น null/ศูนย์อื่น หรือ state ไม่ใช่ `active`), ปิดใช้/ลบแอร์ (`active=0` — ปิดทั้งเหตุการณ์ `ac`, `ac_zone` ที่แอร์นั้นเป็นหัวหน้ากลุ่ม และกลุ่มที่มีแอร์นั้นเป็นสมาชิกใน `detail.acIds`), ลบ gateway → เหตุการณ์ `open`/`technician_requested` ของเป้าหมายนั้นเป็น `resolved` ผ่านเส้นทางปิดเดิม (event ใน timeline ผู้ทำ = admin, note `ปิดอัตโนมัติ: <เหตุผล>`, `incident.changed`, **ไม่มี `incident.notify` → ไม่มี Telegram**) และล้าง `rule_state` ของเป้าหมาย; จำนวนที่ปิดอยู่ใน audit `closedIncidents` เหตุการณ์ระดับห้องที่พึ่งเซนเซอร์ประเมินต่อตามปกติ
  - loop เตือนซ้ำ (`tickReminders`) ข้ามเหตุการณ์ที่เป้าหมายไม่ active แล้ว (เซนเซอร์ไม่ `active`/ถูกลบ/ศูนย์ถูกลบ, แอร์ `active=0`, gateway ถูกลบ) เป็นชั้นป้องกันสำรอง
  - **Gateway** (t17: แทน “เลิกใช้/กลับมาใช้”): `gateways.deleted_at`; admin เท่านั้น: `PATCH /api/gateways/:id {name}` (audit `devices.gateway.rename`), `DELETE /api/gateways/:id` → `{ closedIncidents, unlinkedSensors }` (audit `devices.gateway.delete` {id, topic, name, closedIncidents, unlinkedSensors}): ลบแถว `gateway_credentials` (เพิกถอนรหัสผ่าน MQTT — broker ปฏิเสธการ login ถัดไป และไม่มีบรรทัดใน passwd export), ลบ `sensor_gateways` ของมัน, `sensors.gateway_id = NULL`, ปิดเหตุการณ์ `gateway_offline` ผ่านเส้นทางปิดเดิม (note `ปิดอัตโนมัติ: ลบ gateway`), ตั้ง `deleted_at` และเปลี่ยน topic เป็น `<topic>~deleted~<id>` (soft delete เพราะประวัติอ้าง id) **ไม่มี endpoint/UI กู้คืน** และไม่มี auto-revive: ลบแล้ว rename / สร้างรหัสผ่าน / ลบซ้ำ = 404; ถ้า topic เดิมส่งข้อมูลหรือ LWT มาอีก (broker ทดสอบที่ไม่ตรวจรหัสผ่าน) จะถูกสร้างเป็น gateway ใหม่ที่ไม่รู้จัก (id ใหม่) `GET /api/system/status` คืน `gateways` (เฉพาะที่ยังไม่ลบ); gateway ที่ลบไม่ถูกประเมิน `gateway_offline` migration 012 เปลี่ยน `retired_at` → `deleted_at` และจัดการแถวที่เคย “เลิกใช้” แบบเดียวกัน
  - UI (admin เท่านั้น, ไฟล์ `pages/admin/SensorLifecycle.jsx`): ปุ่ม “ปิดใช้งานชั่วคราว/เปิดใช้งาน” และ “ลบเซนเซอร์” + คำอธิบายใต้ปุ่ม ในรายการเซนเซอร์ ส่วนเซนเซอร์ของศูนย์ รายการเซนเซอร์ใหม่/ที่ไม่ใช้ และแท็บข้อมูลเซนเซอร์ (ลบ = พิมพ์ชื่อเซนเซอร์ตรงตัว); gateway: ทุกการจัดการอยู่ที่หน้า `/admin/gateways` (เพิ่ม, รหัสผ่าน MQTT, ตั้งชื่อ, “⋯” → “ลบ gateway” พิมพ์ชื่อยืนยัน + ข้อความว่าเรียกคืนไม่ได้) ส่วนการ์ด Gateway ใน `/admin/system` เป็นสรุปอ่านอย่างเดียว

### 7.3 หน้าสถานะระบบ + หน้า Gateway (ตัดสินใจ 2026-11-08, ทำใน t17-system-status)
- **Backup**: สถานะอ่านจากโฟลเดอร์ (`itsc-*.sqlite` ใหม่สุด — เวลาจากชื่อไฟล์ ตามเวลาไทย) ไม่ใช่หน่วยความจำ จึงไม่ขึ้น “ยังไม่มี” หลังรีสตาร์ท เก็บ error ล่าสุด (เวลา + ข้อความ) ล้างเมื่อสำเร็จ `level`: ok < 26 ชม., warning 26–48 ชม. (หรือยังไม่เคยมี), error > 48 ชม. หรือรอบล่าสุดล้มเหลว เปิดระบบแล้วถ้า backup ล่าสุดเก่ากว่า 24 ชม. (หรือไม่มี) จะ backup ชดเชย 1 ครั้งหลังเริ่มประมาณ 30 วินาที (ไม่บล็อก startup) แล้วเดินตารางตี 2:30 ต่อ ทุกทางเข้า (ตาราง, ชดเชย, ปุ่ม) ผ่าน `runOnce` ที่ทำทีละครั้ง `POST /api/system/backup` (admin, audit `system.backup`/`system.backup_failed`, 409 `backup_running`) staff อ่านอย่างเดียว
- **Telegram**: `notifier.lastSentAt` = ค่ามากสุดของ (ในหน่วยความจำ, `MAX(sent_at)` ของ `notification_queue`) จึงจำได้หลังรีสตาร์ท; `lastError` {at, reason สั้น ๆ ไม่มี token} ล้างเมื่อส่งสำเร็จ; การ์ดเหลืองเมื่อความพยายามล่าสุดล้มเหลว
- **MQTT**: ตัวนับ (รับแล้ว/ถูกปฏิเสธ/รูปแบบผิด) นับ “ตั้งแต่เปิดระบบ” พร้อมเวลาที่เปิด (`startedAt`)
- **Layout**: การ์ด 6 ใบ ตำแหน่งตายตัว 3×2 ตามลำดับ MQTT · Gateway · ฐานข้อมูล / การเขียนข้อมูล · Telegram · Backup และ snapshot สูงเท่ากันบน desktop; ตำแหน่งไม่ขยับตามสถานะ แถบแดงด้านบนนับเฉพาะส่วน level=error และชื่อส่วนเป็นลิงก์เลื่อนไปที่การ์ด (ไฮไลต์ 2 วินาที) ส่วนเหลืองแยกเป็น “ควรจับตา”
- **การ์ด Gateway**: “ออนไลน์ x/y” + รายการบรรทัดละตัว (จุดสถานะ · ชื่อ + topic ตัวเล็กถ้าต่างกัน · เห็นล่าสุดแบบสั้น · “ได้ยินเซนเซอร์ N ตัว” · ป้าย “ยังไม่ตั้งรหัส”) ไม่มีปุ่ม ตัวออฟไลน์ขึ้นก่อน → ตัวรอติดตั้ง → ตัวออนไลน์; เลื่อนในการ์ดบน desktop (แถบจางที่ขอบล่างเมื่อมีต่อ); มือถือ (≤ 640 px) แสดง 5 ตัวแรก + “ดูทั้งหมด (n)”; ลิงก์ “จัดการ gateway →” ที่หัวการ์ด gateway ที่เพิ่มไว้แต่ `last_seen` ว่าง = “รอติดตั้ง” (เหลือง ไม่ใช่แดง); ระดับการ์ด: แดงถ้าไม่มี gateway/ไม่มีตัวไหนออนไลน์/มีตัวที่เคยส่งข้อมูลแล้วออฟไลน์, เหลืองถ้ามีแต่ตัวรอติดตั้ง, เขียวถ้าออนไลน์หมด
- **หน้า `/admin/gateways`** (เมนู “Gateway” กลุ่มระบบ; admin เต็ม, staff อ่านอย่างเดียว, viewer ไม่มีสิทธิ์): ตารางเต็มความกว้าง (ชื่อ, Topic, สถานะ, เห็นล่าสุด, ได้ยินเซนเซอร์, รหัสผ่าน MQTT [ป้าย ตั้งแล้ว/ยังไม่ตั้ง], คอลัมน์เฟิร์มแวร์/IP โผล่เมื่อเซิร์ฟเวอร์ส่งค่ามา — เตรียมไว้ให้ t14) มือถือเป็นการ์ด; t14 เพิ่มหน้าติดตั้ง `/admin/gateways/install` และหน้าตั้งค่า `/admin/gateways/:id` (admin เท่านั้น ดู 7.4)

### 7.4 ติดตั้งและตั้งค่า gateway จากเว็บ (ตัดสินใจ 2026-11-08, ทำใน t14-gateway-web-setup)

ที่มา: ไม่ต้องให้คนพิมพ์คำสั่ง Tasmota เอง Wi-Fi หลักของ ITSC เป็น WPA2-Enterprise จึงใช้ SSID แยกสำหรับ IoT (WPA2-PSK); พอร์ต MQTT เปิดถึง server แล้ว ทั้งหมด **admin เท่านั้น** (staff/viewer: ไม่มีปุ่ม, หน้าตอบ “ไม่มีสิทธิ์เข้าถึงหน้านี้”, API 403), ตรวจ input ด้วย zod, บันทึก audit, ข้อความไทย

- **หน้า `/admin/gateways/install` “ติดตั้ง gateway”** (ปุ่มที่หัวหน้า Gateway): ตรวจ Web Serial (Chrome/Edge บนคอมพิวเตอร์) และ secure context (HTTPS/localhost) ไม่ผ่านก็บอกเป็นภาษาไทยว่าต้องใช้อะไร (`frontend/src/lib/gatewayInstall/capabilities.js`) โหมด “ติดตั้งใหม่” = แฟลช Tasmota32-Bluetooth ด้วย **esp-web-tools** (dependency ของ frontend, โหลดแบบ lazy ผ่าน Vite ไม่ใช้ CDN) โดยเรียก `flash()` ของมัน (`esp-web-tools/dist/flash.js`) ผ่าน `frontend/src/lib/gatewayInstall/flashSession.js` — ไม่ใช้หน้าต่างสำเร็จรูป `<esp-web-install-button>` เพราะมันเก็บข้อผิดพลาดไว้ในกล่องของตัวเองเป็นภาษาอังกฤษ หน้าเว็บจึงแสดงแถบความคืบหน้าและข้อความไทยตามรหัส (`flash_init_failed` ติดต่อชิปไม่ได้, `flash_unsupported`, `flash_download_failed`, `flash_write_failed`, `flash_manifest_failed`, `port_busy`, `no_device`) พร้อมขั้นที่หยุดและรายละเอียดทางเทคนิค manifest มาจาก backend `GET /api/gateways/install/manifest` (admin; `ESP32`, `parts[{path:/api/firmware/tasmota32-bluetooth.factory.bin, offset:0}]`, `new_install_improv_wait_time: 0`); โหมด “ตั้งค่าใหม่ผ่าน USB” = ข้ามการแฟลช ส่งค่าตั้งใหม่อย่างเดียว (gateway ออฟไลน์/ใส่ Wi-Fi ผิด)
- **firmware ที่ปักหมุด** (`backend/src/modules/gatewayfw/store.js`): Tasmota **16.0.0** `tasmota32-bluetooth.factory.bin` (แฟลชเปล่า) + `tasmota32-bluetooth.bin` (OTA) พร้อมขนาดและ SHA-256 (ตารางใน `docs/gateway-install.md` A.2) ไฟล์ไม่อยู่ใน git: `npm run fetch-firmware -w backend` ดาวน์โหลดเข้า `<DATA_DIR>/firmware` และปฏิเสธไฟล์ที่ checksum ไม่ตรง; server ตรวจ size + SHA-256 อีกครั้งก่อนเสิร์ฟ (cache ตาม mtime) `GET /api/firmware/:name` เป็น public (gateway โหลดเองไม่ล็อกอิน) เฉพาะ 2 ชื่อข้างบนที่ checksum ตรง `GET /api/gateways/install/info` (admin) คืน `{ firmware:{version,factoryReady,otaReady}, defaults }`
- **ตั้งค่าบอร์ดผ่าน USB** (`frontend/src/lib/gatewayInstall/installMachine.js` + `serialSession.js`, 115200 baud, คำสั่งทางสายอนุกรม): ตัวสร้างคำสั่งหนึ่งเดียวอยู่ที่ **`shared/tasmota.js`** (ใช้ร่วมกับ backend): \`Backlog SSId1 …; Password1 …; [SSId2; Password2;] Topic; [FriendlyName1;] MqttHost; MqttPort; MqttUser(=Topic); MqttPassword; TelePeriod 60; SetOption115 1\` แล้ว \`Restart 1\` — ทุกชื่อคำสั่งตรวจกับเอกสาร Tasmota (Backlog ≤ 30 คำสั่ง คั่น \`;\`, MqttHost ห้าม \`.local\`, MqttPassword ≥ 5, TelePeriod 10–3600, WiFi password ≤ 64) ค่าที่มี \`;\`/ขึ้นบรรทัดถูกปฏิเสธ pvvx ไม่ต้องมีตัวเลือกพิเศษ นอกจาก \`SetOption115 1\` ขั้นตอน (progress บนหน้า): สร้าง gateway + รหัสผ่าน MQTT (\`POST /api/gateways\`, \`POST /api/gateways/:id/mqtt-password\` — รหัสผ่านไม่แสดงให้คนเห็น ส่งลงบอร์ดอย่างเดียว) → เปิดพอร์ต → ตรวจว่าบอร์ดตอบ (\`Status 5\`) → ส่งค่า → รีสตาร์ท → รอ IP (Wi-Fi) → รอ \`MQT: Connected\` → รอเซิร์ฟเวอร์เห็น LWT Online + ข้อมูลเซนเซอร์ (\`GET /api/gateways/:id/install-status?since=\` ทุก 3 วินาที สูงสุด 3 นาที) → “ติดตั้งสำเร็จ” + รายการ MAC (รูปแบบมีโคลอน) + ลิงก์หน้าเซนเซอร์; ออนไลน์แต่ไม่ได้ยินเซนเซอร์ภายใน 1 นาที = สำเร็จพร้อมคำแนะนำ ข้อผิดพลาดมีข้อความไทย: พอร์ตถูกใช้ / ไม่ได้เลือกอุปกรณ์ / บอร์ดไม่ตอบ / Wi-Fi (รหัสผิด, หาไม่เจอ, หมดเวลา — อ่านจาก log Tasmota) / MQTT (rc 4,5 = ถูกปฏิเสธ; rc อื่น = ต่อไม่ได้) / เซิร์ฟเวอร์ไม่เห็น gateway; การแฟลชล้มเหลวแสดงโดยหน้าต่างของ esp-web-tools (อังกฤษ) จึงมีรายการ “แฟลชไม่สำเร็จ?” ภาษาไทยใต้ปุ่ม **รหัสผ่าน Wi-Fi ไม่ถูกส่งไป server เลย** ไม่อยู่ใน audit/ข้อความผิดพลาด; จำเฉพาะ **ชื่อ** Wi-Fi (SSID1, SSID2) กับที่อยู่/พอร์ต broker ไว้กรอกให้ครั้งต่อไป (\`PUT /api/gateways/install/defaults\` → \`settings\` \`gateway_wifi_ssid\`, \`gateway_wifi_ssid2\`, \`gateway_mqtt_host\`, \`gateway_mqtt_port\`, audit \`settings.gateway_install\`)
- **ตั้งค่าจากระยะไกลผ่าน MQTT** (หน้า \`/admin/gateways/:id\`, คลิกชื่อในหน้า Gateway): backend (\`gatewaycmd/service.js\`) publish \`cmnd/<topic>/<Command>\` ผ่าน MQTT client ของ ingest และอ่านคำตอบจาก \`stat/<topic>/RESULT|STATUS0\` (ingest subscribe \`stat/+/+\` แล้วส่งเป็น bus event \`gateway.stat\` — ไม่นับเป็นข้อความ telemetry) ทีละคำสั่งต่อ gateway, timeout 6 วินาที (\`no_reply\` → 504), จำกัด 12 คำสั่ง/นาที/gateway (\`rate_limited\` → 429), ไม่มี MQTT → 503 \`unavailable\` Endpoints (admin): \`GET /api/gateways/:id/remote\` (สถานะล่าสุดที่เก็บในหน่วยความจำ, \`mqttPendingAt\`, firmware ที่ปักหมุด, OTA URL), \`POST …/remote/refresh\` (\`Status 0\` → IP, รุ่น, SSID, RSSI/Signal, uptime, TelePeriod), \`…/tele-period {seconds 10..3600}\`, \`…/restart\`, \`…/upgrade\` (\`OtaUrl\` = \`<FIRMWARE_PUBLIC_URL ?? PUBLIC_BASE_URL>/api/firmware/tasmota32-bluetooth.bin\` ≤ 100 ตัวอักษร แล้ว \`Upgrade 1\`; 409 \`firmware_missing\` ถ้าไฟล์ยังไม่มี), \`…/wifi {ssid,password,keepOld:{password}|null}\` (keepOld บังคับระบุ: เก็บ SSID ปัจจุบัน — อ่านจาก \`Status 0\` — เป็น \`SSId2\` พร้อมรหัสผ่านเดิมที่แอดมินกรอก แล้วตั้งอันใหม่เป็น \`SSId1\`; รหัสผ่านส่งต่อ gateway อย่างเดียว ไม่เก็บ/ไม่ audit), \`…/mqtt-password\` (POST = เริ่มเปลี่ยน, DELETE = ยกเลิก) ส่วน “ตั้งชื่อ” ใช้ \`PATCH /api/gateways/:id\` เดิม UI: ตั้งแต่ “สถานะ” (ปุ่ม **รีเฟรชสถานะ**) และ “ตั้งค่า” แถวละหนึ่งอย่าง พร้อมกล่องยืนยันทุกการกระทำ (เปลี่ยน Wi-Fi มีคำเตือนแรง); gateway “รอติดตั้ง” ส่งคำสั่งไม่ได้ (ปุ่มปิด + ชี้ไปหน้าติดตั้ง); ทุกการกระทำ audit \`devices.gateway.remote.{tele_period,restart,upgrade,wifi,mqtt_password,mqtt_password_cancel}\` ทั้งสำเร็จและไม่สำเร็จ (\`ok\`, \`error\`) และ \`…mqtt_password_applied\` เมื่อ gateway ต่อกลับ ไม่มีรหัสผ่านใน detail; \`/api/system/status\` เพิ่ม \`firmware\`/\`ip\` ของ gateway ที่ขอสถานะแล้ว (หน้า Gateway แสดงคอลัมน์เมื่อมีค่า)
- **เปลี่ยนรหัส MQTT แบบสองจังหวะ** (migration 013–014: \`gateway_credentials.pending_hash\`, \`pending_at\`, \`pending_exported_at\`, \`promoted_at\` — สถานะอยู่ในฐานข้อมูล ไม่ใช่หน่วยความจำ จึงไม่หายเมื่อ backend รีสตาร์ท): รหัสใหม่ถูกเก็บเป็นแฮชคู่กับรหัสเดิม และส่ง \`Backlog MqttPassword <ใหม่>\` ให้ gateway **broker ในตัว (\`dbAuth\`)** รับทั้งสองรหัส และเปลี่ยนรหัสใหม่ให้เป็นรหัสเดียว **ที่จังหวะที่ gateway ล็อกอินด้วยรหัสใหม่** (\`createMqttAuthenticator({ onPendingMatch })\` → UPDATE ในฐานข้อมูล) backend ตรวจ \`promoted_at\` ตอน LWT Online แล้วเขียน audit \`…mqtt_password_applied\` **Mosquitto** เก็บได้รหัสเดียวต่อผู้ใช้: \`export-mqtt\` เขียน**เฉพาะรหัสใหม่**ลง \`passwd\` (รหัสเดิมใช้ไม่ได้ทันทีที่รีสตาร์ท broker) และทำเครื่องหมาย \`pending_exported_at\`; gateway ที่ Online หลังจากนั้นถือว่าใช้รหัสใหม่ → promote (\`promoteExportedMqttPending\`) ถ้าไม่มีคำตอบ (\`no_reply\`) รหัสใหม่ยังค้างเป็น pending (gateway อาจรับไปแล้ว) และกดยกเลิกได้ (\`DELETE\` → คืน \`cancelled:false\` เมื่อไม่มี pending แล้ว เช่นรหัสใหม่ถูกใช้ไปแล้ว จึงไม่ทำให้ gateway หลุด) คำสั่งที่ไม่ได้ส่งออกเลย (rate limit, ไม่มี MQTT) ล้าง pending ทันที ย้อนกลับกรณี Mosquitto: ยกเลิก + export-mqtt อีกครั้ง; \`POST …/mqtt-password\` เดิม (สร้างรหัสผ่านใหม่แบบแสดงครั้งเดียว) ล้าง pending การจับคู่คำตอบ: RESULT จับคู่ด้วย **key ของ JSON (= ชื่อคำสั่ง)** — Backlog ตอบทีละคำสั่ง จึงรอคำตอบของคำสั่งสุดท้าย และคำตอบที่มาช้าของคำสั่งก่อนหน้าไม่ไปจบคำสั่งถัดไป (\`{"Command":"Unknown"}\` นับเป็น \`rejected\`)
- **ACL** (\`gatewayauth/acl.js\`, \`export.js\`, \`infra/mosquitto/acl.example\`): backend publish \`cmnd/<gateway>/<Command>\` (3 ระดับ) และ subscribe \`tele/#\`, \`stat/#\`; gateway publish \`tele/<ตัวเอง>/…\` กับ \`stat/<ตัวเอง>/…\` และ subscribe \`cmnd/<ตัวเอง>/…\`
- **simulator** ตอบ \`cmnd/<gw>/Status|TelePeriod|Restart|OtaUrl|Upgrade|Backlog|SSId*|MqttPassword\` แบบ Tasmota (\`simulator/src/tasmota.js\`; ไม่ได้เปลี่ยนรอบส่งจริง; \`--no-restart-offline\` ไม่ให้ LWT สะดุดตอน Restart — E2E ใช้) และบอร์ดจำลอง Web Serial (\`frontend/src/lib/gatewayInstall/fakePort.js\`) ใช้ทดสอบ install state machine ทั้ง unit และ E2E
- **ไม่ได้ทดสอบกับฮาร์ดแวร์จริง**: การแฟลชด้วยปุ่ม esp-web-tools, ข้อความ log ของ Tasmota ที่ใช้แยกสาเหตุ Wi-Fi/MQTT, การใช้พอร์ตเดิมต่อหลังแฟลช — ผู้ใช้ต้องทดลองกับ ESP32 + เซนเซอร์ pvvx จริงก่อนใช้งาน (รายการใน \`docs/gateway-install.md\` A.5)

## 8. หน้าเว็บ
> สิทธิ์ (ตัดสินใจ 2026-11-04, ทำใน t1-roles): **staff ดูหน้า “จัดการ” ได้ทุกหน้าแบบอ่านอย่างเดียว** (✓ดู = ไม่มีปุ่มเพิ่ม/แก้/บันทึก/ลบ/อัปโหลด, ช่องกรอกถูกปิดหรือแสดงเป็นข้อความ, ทุก endpoint ที่เขียนตอบ 403) ยกเว้น **ผู้ใช้ และ Telegram เป็น admin เท่านั้น** (ซ่อนเมนู, พิมพ์ URL เองได้หน้า “ไม่มีสิทธิ์”, GET API ตอบ 403); **viewer ไม่เห็นข้อมูลดิบ** (`GET /api/sensors/:id/raw` ตอบ 403) และไม่มีเมนูจัดการ

| หน้า | ผู้เข้าชม | เจ้าหน้าที่ | admin | เนื้อหา |
|---|:-:|:-:|:-:|---|
| เข้าสู่ระบบ | ✓ | ✓ | ✓ | ไม่มีการสมัครเอง |
| Dashboard | ✓ | ✓ | ✓ | KPI (เฉลี่ย, ออนไลน์ n/N, เหตุการณ์เปิด, อัปเดตล่าสุด), ผังห้องสด, กราฟแนวโน้ม, กราฟสัดส่วนในเกณฑ์/นอกเกณฑ์, ตาราง |
| ผังห้อง 2D/3D | ✓ | ✓ | ✓ | สลับมุมมอง, heatmap, ค่าประมาณที่แอร์แสดงเป็น `~X °C` จากเซนเซอร์เท่านั้น (ไม่มี % / confidence; ถ้าข้อมูลไม่พอแสดง `~ ข้อมูลไม่พอ`) |
| เหตุการณ์ (ดู) | ✓ | ✓ | ✓ | รายการพร้อมตัวกรอง, หน้ารายละเอียด + timeline |
| เหตุการณ์ (กดปุ่ม/หมายเหตุ) | | ✓ | ✓ | แจ้งช่าง / ซ่อมแล้ว / หมายเหตุ |
| ประวัติ | ✓ | ✓ | ✓ | กรองวันที่/ห้อง/เซนเซอร์/สถานะ, กราฟ, ตาราง |
| Export PDF/CSV | ✓ | ✓ | ✓ | PDF ทำฝั่ง server (pdfmake + ฟอนต์ Sarabun) (ตัดสินใจ 2026-11-08, t2-viewer-export: ผู้เข้าชมส่งออกได้เหมือน เจ้าหน้าที่; CSV มีแค่ avg/min/max ไม่มีข้อมูลดิบ) |
| เซนเซอร์ `/admin/sensors` | | ✓ดู | ✓ | รายการทุกศูนย์ + กรองศูนย์; เพิ่มด้วย ชื่อ + MAC + ศูนย์ (ถ้า gateway เคยได้ยิน MAC นั้นจะใช้แถวเดิม); หลังเพิ่มถาม “สอบเทียบตอนนี้ / ข้ามไปก่อน / วางบนผัง” |
| รายละเอียดเซนเซอร์ `/admin/sensors/:id` | | ✓ดู (ข้อมูล, ข้อมูลดิบ, ประวัติสอบเทียบ — ไม่มีวิซาร์ดสอบเทียบ) | ✓ | แท็บ ข้อมูล (แก้ชื่อ/ศูนย์, ปิด-เปิด), ข้อมูลดิบ (`GET /api/sensors/:id/raw?hours=1\|6\|24`: temp_raw, temp, ความชื้น, แบต, RSSI), สอบเทียบ (ตามหัวข้อ 6 + ประวัติ + เปรียบเทียบ). `/calibration` redirect มาที่นี่ |
| ตั้งค่าศูนย์ | | ✓ดู | ✓ | ห้อง, เวลาเปิด-ปิดรายวัน, ผัง, แอร์, เซนเซอร์ของศูนย์ (ลิงก์ไปหน้ารายละเอียดเซนเซอร์), gateway; admin: **ลบศูนย์** (archive, พิมพ์ชื่อยืนยัน) (กู้คืนไม่ได้ ดู 7.1) |
| กฎแจ้งเตือน | | ✓ดู | ✓ | เปิด/ปิด, พารามิเตอร์, แจ้งซ้ำ (staff เห็นค่าแต่แก้ไม่ได้) |
| Telegram | | | ✓ | chat id, ทดสอบส่ง (admin เท่านั้น) |
| ผู้ใช้ | | | ✓ | เพิ่ม/ปิดบัญชี/เปลี่ยน role/รีเซ็ตรหัส (admin เท่านั้น) |
| สถานะระบบ + audit log | | ✓ดู | ✓ | MQTT, gateway, DB size, คิว Telegram, backup ล่าสุด |

ข้อมูลสดมาทาง Socket.IO และถ้าหลุดจะ fallback เป็น polling ทุก 30 วินาที

---

## 9. ความปลอดภัย
ปิดทุกข้อที่พบใน `SECURITY_AUDIT_REPORT.md` ของต้นแบบ:
- bcrypt cost 12, ล็อกบัญชี 15 นาทีหลังใส่รหัสผิด 5 ครั้ง, จำกัดอัตรา `/api/login` ต่อ IP
- Cookie `HttpOnly; Secure; SameSite=Lax` และ session หมดอายุ 12 ชั่วโมง
- CORS อนุญาตเฉพาะ origin ตัวเอง และ endpoint ที่เปลี่ยนข้อมูลตรวจ `Origin`
- RBAC บังคับที่ server ทุก route (ไม่ fail-open) ส่วน UI แสดงปุ่มตามสิทธิ์ (conditional render ไม่ใช่ซ่อนด้วย CSS)
- ตรวจทุก request body/query ด้วย zod และกรองชื่อจาก MQTT
- ไม่ใช้ `dangerouslySetInnerHTML` และ CSV export ใส่ `'` นำหน้าเซลล์ที่ขึ้นต้นด้วย `= + - @`
- ตรวจ MIME/magic bytes และขนาดของไฟล์อัปโหลด และตั้งชื่อไฟล์ใหม่เป็น uuid
- audit log บันทึก login (สำเร็จ/ล้มเหลว), การเปลี่ยนแปลงข้อมูลอุปกรณ์/กฎ/ผู้ใช้, การกดปุ่มเหตุการณ์ และการ export
- ไม่มี credentials hardcode และไม่มี debug log ใน production

---

## 10. การรับมือข้อผิดพลาด
| สถานการณ์ | การรับมือ |
|---|---|
| MQTT หลุด | reconnect อัตโนมัติ (backoff), สถานะแสดงบน UI, ถ้าหลุดเกิน 180 วินาทีเปิดเหตุการณ์ `gateway_offline` |
| payload ผิดรูปแบบ | ข้าม, log, นับในหน้าสถานะระบบ |
| เขียน DB ไม่ได้ | log error และ retry batch ถัดไป ถ้า buffer > 10,000 แถวให้ทิ้งแถวเก่าสุดและแจ้ง admin |
| Telegram ส่งไม่ได้ | คิวใน DB + backoff และแสดงจำนวนค้างบนหน้าสถานะ |
| IDW ไม่มีเซนเซอร์ online ในห้อง | ไม่คำนวณ ไม่ประเมินกฎ A/B/C และแสดง "ไม่มีข้อมูล" |
| backend restart | session เก็บใน DB จึงไม่มีใครถูก logout, คิว Telegram ไม่หาย, สถานะกฎคำนวณใหม่จากข้อมูล 60 นาทีล่าสุด |

---

## 11. การทดสอบ
- **Unit (Vitest):** Tasmota parser, IDW + confidence, กฎทั้ง 7 ข้อ (ใช้ข้อมูลจำลองตามเวลา), state machine ของเหตุการณ์ + การแจ้งซ้ำ, การคำนวณ calibration, RBAC middleware, CSV escaping
- **Integration:** simulator → Mosquitto (container) → backend → DB → REST/Socket.IO
- **E2E (Playwright):** login → เห็นค่าสด → simulator ทำให้แอร์เสีย → เหตุการณ์เปิด (mock Telegram) → แจ้งช่าง → ซ่อมแล้ว, admin วางเซนเซอร์บนผัง, export PDF ภาษาไทย
- **หน้างาน:** ติดตั้งจริงในห้อง Co-Working, วัดเทียบกับ reference, เก็บข้อเสนอแนะจากเจ้าหน้าที่ (เอกสาร 10.6–10.7)
- **เกณฑ์ผ่าน:**
  - dashboard อัปเดต ≤ 60 วินาทีหลัง Tasmota ส่ง
  - Telegram ส่งออก ≤ 10 วินาทีหลังเหตุการณ์เปิด
  - ความคลาดเคลื่อนหลัง calibration ≤ ±0.5 °C

---

## 12. ลำดับการสร้าง (สอดคล้องกับตารางแผนในเอกสารข้อ 11)
| Milestone | ช่วง | สิ่งที่ได้ |
|---|---|---|
| M0 รากฐาน | พ.ย.–ธ.ค. 69 | repo, docker-compose, กำหนดรูปแบบ payload, simulator, migrations, auth + users |
| M1 ข้อมูลสด | ธ.ค. 69–ม.ค. 70 | ingest, storage, realtime, Dashboard พื้นฐาน, หน้า Calibration/เปรียบเทียบเซนเซอร์ |
| M2 แจ้งเตือน | ก.พ. 70 | incidents, notifier, กฎ out_of_range/offline/battery, การแจ้งซ้ำ |
| M3 ผังห้อง | มี.ค. 70 | ตัวแก้ไขผัง 2D, IDW, heatmap, มุมมอง 3D (สร้างอัตโนมัติ / .glb) |
| M4 วิเคราะห์แอร์ + รายงาน | เม.ย.–มิ.ย. 70 | กฎ A/B/C, ประวัติ, PDF/CSV, ทดสอบหน้างาน |
| M5 ปรับปรุง | มิ.ย.–ส.ค. 70 | แก้ข้อผิดพลาด, ปรับความปลอดภัย, คู่มือ, รายงานโครงงาน |

แต่ละ milestone จะมี implementation plan แยก และ M0 เป็นแผนแรก

---

## 13. คำถามที่ยังเปิดอยู่ (ไม่บล็อก M0)
1. ตำแหน่งติดตั้งเซนเซอร์ 3 ตัวในห้อง Co-Working (admin วางบนผังหลังติดตั้ง แต่ควรเลือกตำแหน่งที่ให้ confidence ของแอร์ทั้ง 4 ตัว ≥ 0.3)
2. เวลาเปิด-ปิดศูนย์จริง (ใช้กับกฎ A และ C)
3. ชื่อโดเมนและ cert บน server ของ ITSC
4. วิธีที่ใช้ถอดรหัส LYWSD03MMC (bind key หรือ custom firmware)
