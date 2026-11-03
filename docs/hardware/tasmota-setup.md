# คู่มือตั้งค่า Gateway (ESP32 + Tasmota) และเซนเซอร์ LYWSD03MMC

เอกสารนี้ประกอบ spec หัวข้อ 3 (ข้อมูลจากอุปกรณ์) ข้อมูลที่ต้องยืนยันกับอุปกรณ์จริงจะมีเครื่องหมาย **[ตรวจกับอุปกรณ์จริง]**

## 1. Firmware ของ ESP32

- ใช้ Tasmota32 รุ่นที่มี **MI32** (ไดรเวอร์ BLE สำหรับเซนเซอร์ Xiaomi) เช่น `tasmota32-bluetooth.bin` จาก <https://ota.tasmota.com/tasmota32/release/>
- แฟลชครั้งแรกผ่านสาย USB ด้วย <https://tasmota.github.io/install/> แล้วต่อ Wi-Fi ตามขั้นตอนของหน้า setup
- บางรุ่นต้องเปิดใช้ MI32 ด้วยคำสั่ง `SetOption115 1` แล้วสั่ง `Restart 1` **[ตรวจกับอุปกรณ์จริง]** ว่ารุ่นที่ใช้ต้องการหรือไม่

## 2. ตั้งค่า MQTT

ใน Tasmota Console (ตั้ง `Topic` ให้ไม่ซ้ำกันทุก gateway เพราะ ACL ผูกกับชื่อนี้):

```
Backlog Topic tasmota_DC93AC; MqttHost <ip-หรือ-ชื่อ-server>; MqttPort 1883; MqttUser tasmota_DC93AC; MqttPassword <รหัสผ่าน>
TelePeriod 60
```

- `TelePeriod 60` ทำให้ส่ง `tele/<topic>/SENSOR` ทุก 60 วินาที ตามที่ spec กำหนด
- Tasmota ส่ง `tele/<topic>/LWT` เป็น `Online` / `Offline` อัตโนมัติ (ใช้ตรวจ gateway หลุด)
- MqttUser ต้องตรงกับ user ใน `infra/mosquitto/acl` (ดู `acl.example`) เพื่อให้ publish ได้เฉพาะ `tele/<topic>/#` (ACL ใช้ `pattern write tele/%u/#` จึงไม่ต้องเพิ่มบล็อกใหม่ต่อ gateway แค่สร้าง user ด้วย `mosquitto_passwd` ชื่อเดียวกับ Topic)

## 3. เซนเซอร์ LYWSD03MMC: ต้องเลือกวิธีรับข้อมูล

LYWSD03MMC ที่ใช้ firmware โรงงานเข้ารหัสข้อมูล มี 2 ทางเลือก:

| วิธี | สรุป | หมายเหตุ |
|---|---|---|
| A. แฟลช **pvvx** (custom firmware, รุ่น ATC ใช้ได้เช่นกัน) | เซนเซอร์ส่งค่า advertising แบบไม่เข้ารหัส แล้ว MI32 อ่านแบบ passive ไม่ต้องมีคีย์ | แฟลชผ่านเว็บ (Web Bluetooth) จากโปรเจกต์ pvvx/THB2 หรือ ATC_MiThermometer **[ตรวจกับอุปกรณ์จริง]** ว่า advertising type ที่เลือกถูกอ่านได้โดย Tasmota รุ่นที่ใช้ |
| B. firmware โรงงาน + **bind key** | ดึง bind key ของแต่ละตัวจาก Mi Home (เครื่องมือ token extractor) แล้วใส่ให้ Tasmota ผ่านคำสั่ง `MI32Key` | รูปแบบคำสั่งและการรองรับขึ้นกับรุ่น Tasmota โปรดอ้างอิงเอกสาร MI32 ของรุ่นที่ใช้ **[ตรวจกับอุปกรณ์จริง]** |

**วิธีที่ใช้จริง:** _ยังไม่ได้เลือก_ (spec หัวข้อ 13 คำถามเปิดข้อ 4) เมื่อเลือกแล้วให้บันทึกที่นี่: วิธี, รุ่น Tasmota, รุ่น firmware ของเซนเซอร์ และวันที่

หลังเซนเซอร์ถูกค้นพบ ตรวจรายการด้วยคำสั่ง `MI32Sensors` (หรือหน้า web ของ Tasmota) ควรเห็นอุณหภูมิ ความชื้น และแบตเตอรี่ของแต่ละตัว

## 4. ตรวจ payload ด้วย mosquitto_sub

```
mosquitto_sub -h <server> -p 1883 -u backend -P <รหัสผ่าน> -t "tele/#" -v
```

ตัวอย่างที่ถูกต้อง (ระบบอ่านทุก key ที่เป็น object และมี `Temperature`):

```
tele/tasmota_DC93AC/LWT Online
tele/tasmota_DC93AC/SENSOR {"Time":"2026-07-30T10:00:00","MI_A4C1384167E1":{"mac":"a4c1384167e1","Temperature":24.7,"Humidity":55.1,"Battery":88,"RSSI":-71}}
```

ถ้าไม่มี `SENSOR` ภายใน 1–2 นาที: ตรวจว่าเซนเซอร์อยู่ในระยะ BLE ของ ESP32 (ไม่เกิน ~10 ม. ในห้องที่ไม่มีสิ่งกีดขวางมาก), ตรวจ bind key / firmware ตามหัวข้อ 3 และดู log ใน Tasmota Console

ไม่มี hardware: ใช้ simulator แทนได้ `node simulator/src/index.js --url mqtt://localhost:1883 --scenario normal --interval 5`

## 5. ความปลอดภัย

- Mosquitto ปิด anonymous (`allow_anonymous false`) แยก user ต่อ gateway และจำกัดด้วย ACL
- ห้าม commit `infra/mosquitto/passwd`, `infra/mosquitto/acl` หรือไฟล์ `.env` (อยู่ใน `.gitignore`/`.dockerignore`)
