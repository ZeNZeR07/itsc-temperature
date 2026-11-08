// Thai texts for everything that can go wrong while installing / configuring a gateway from the web.
const MESSAGES = {
  // input (same codes as shared/tasmota.js)
  ssid_required: 'กรุณากรอกชื่อ Wi-Fi (SSID)',
  ssid_too_long: 'ชื่อ Wi-Fi ยาวเกิน 32 ไบต์',
  password_too_short: 'รหัสผ่าน Wi-Fi ต้องยาวอย่างน้อย 8 ตัวอักษร',
  password_too_long: 'รหัสผ่าน Wi-Fi ยาวเกิน 64 ตัวอักษร',
  value_forbidden_char: 'ชื่อ/รหัสผ่านมีอักขระที่ใช้ไม่ได้ (เครื่องหมาย ; หรือการขึ้นบรรทัดใหม่) เพราะ Tasmota ใช้ ; คั่นคำสั่ง — ตั้ง Wi-Fi ให้ไม่มีอักขระนี้',
  mqtt_host_required: 'กรุณากรอกที่อยู่ MQTT broker (IP หรือชื่อเครื่อง server)',
  mqtt_host_local: 'ที่อยู่ MQTT ห้ามลงท้ายด้วย .local (Tasmota หาชื่อแบบนี้ไม่เจอ) — ใช้เลข IP ของ server แทน',
  mqtt_port_invalid: 'พอร์ต MQTT ต้องเป็นตัวเลข 2–32766 (ปกติ 1883)',
  mqtt_password_short: 'รหัสผ่าน MQTT สั้นเกินไป',
  mqtt_topic_invalid: 'Topic ใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข _ และ - (ไม่เกิน 64 ตัว ไม่มีช่องว่าง)',
  tele_period_invalid: 'รอบส่งค่าต้องอยู่ระหว่าง 10–3600 วินาที',
  // the USB port
  no_device: 'ยังไม่ได้เลือกอุปกรณ์ — กด “เลือกพอร์ต USB” แล้วเลือกบอร์ด ESP32 ในหน้าต่างของเบราว์เซอร์ (ไม่เห็นในรายการ: ลองสาย USB อื่นที่ส่งข้อมูลได้ หรือติดตั้งไดรเวอร์ CP210x / CH340)',
  port_busy: 'เปิดพอร์ต USB ไม่ได้ — มีโปรแกรมหรือแท็บอื่นใช้พอร์ตนี้อยู่ (Arduino IDE, PuTTY, หน้าแฟลช Tasmota, แท็บอื่นของเว็บนี้) ปิดแล้วลองใหม่ หรือถอดสายแล้วเสียบใหม่',
  no_response: 'บอร์ดไม่ตอบ — ตรวจว่าเลือกพอร์ตถูกตัว และบอร์ดลง Tasmota แล้ว (ถ้าเพิ่งแฟลช รอสัก 20 วินาทีแล้วลองใหม่ หรือกลับไปแฟลชใหม่) แล้วกดปุ่ม EN/RESET บนบอร์ดหนึ่งครั้ง',
  // WiFi (read from the Tasmota log)
  wifi_bad_password: 'Wi-Fi ไม่ติด: รหัสผ่าน Wi-Fi ไม่ถูกต้อง — ตรวจรหัสผ่านของ SSID นี้ แล้วกดตั้งค่าใหม่ผ่าน USB',
  wifi_not_found: 'Wi-Fi ไม่ติด: บอร์ดหา Wi-Fi ชื่อนี้ไม่เจอ — ตรวจตัวสะกดของ SSID, ว่าบอร์ดอยู่ในระยะสัญญาณ และว่าเป็น Wi-Fi แบบ 2.4 GHz (ESP32 ไม่รองรับ 5 GHz) และไม่ใช่ WPA2-Enterprise',
  wifi_failed: 'Wi-Fi ไม่ติด: บอร์ดต่อ Wi-Fi ไม่สำเร็จภายในเวลาที่กำหนด — ตรวจชื่อ/รหัสผ่าน ระยะสัญญาณ และว่าเป็น Wi-Fi 2.4 GHz แบบรหัสผ่านเดียว (WPA2-PSK)',
  // MQTT (read from the Tasmota log)
  mqtt_bad_credentials: 'MQTT ไม่ติด: broker ปฏิเสธชื่อผู้ใช้/รหัสผ่าน — ถ้า broker เป็น Mosquitto ต้องรัน export-mqtt แล้วรีสตาร์ท broker ก่อน (คู่มือ §4) แล้วกดตั้งค่าใหม่ผ่าน USB',
  mqtt_unreachable: 'MQTT ไม่ติด: บอร์ดต่อ broker ไม่ได้ — ตรวจที่อยู่ (host) และพอร์ตว่าถูกต้อง, server เปิดอยู่, และ firewall เปิดพอร์ต 1883 จาก Wi-Fi ของ gateway',
  mqtt_failed: 'MQTT ไม่ติด: บอร์ดต่อ broker ไม่สำเร็จภายในเวลาที่กำหนด — ตรวจที่อยู่ พอร์ต และรหัสผ่าน',
  // our server
  backend_timeout: 'บอร์ดแจ้งว่าต่อ MQTT ได้แล้ว แต่เซิร์ฟเวอร์ยังไม่เห็น gateway นี้ — ตรวจว่าที่อยู่ MQTT ที่กรอกเป็น broker ของระบบนี้จริง และ Topic ตรงกับชื่อ gateway',
  api_failed: 'เซิร์ฟเวอร์ตอบกลับผิดพลาด ลองใหม่อีกครั้ง',
};

export function installErrorMessage(code) {
  return MESSAGES[code] ?? 'เกิดข้อผิดพลาดที่ไม่คาดคิด ลองใหม่อีกครั้ง';
}

export const STEP_LABELS = {
  gateway: 'สร้าง gateway และรหัสผ่าน MQTT ในระบบ',
  open: 'เปิดพอร์ต USB',
  alive: 'ติดต่อบอร์ด (Tasmota)',
  settings: 'ส่งค่าตั้ง Wi-Fi และ MQTT ให้บอร์ด',
  restart: 'รีสตาร์ทบอร์ด',
  wifi: 'บอร์ดเชื่อมต่อ Wi-Fi',
  mqtt: 'บอร์ดเชื่อมต่อ MQTT broker',
  backend: 'รอเซิร์ฟเวอร์เห็น gateway และสัญญาณเซนเซอร์',
};
