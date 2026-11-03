export const TYPE_TITLE = {
  temp_out_of_range: 'อุณหภูมินอกเกณฑ์',
  sensor_offline: 'เซนเซอร์หยุดส่งข้อมูล',
  gateway_offline: 'Gateway ออฟไลน์',
  low_battery: 'แบตเตอรี่เซนเซอร์ต่ำ',
  ac_zone_hotter: 'โซนแอร์ร้อนกว่าโซนอื่น',
  ac_baseline_dev: 'โซนแอร์ผิดจากค่าปกติ',
  ac_slow_cooldown: 'ห้องเย็นช้าหลังเปิดแอร์',
};

export const STATE_LABEL = {
  open: 'เปิดอยู่',
  technician_requested: 'แจ้งช่างแล้ว',
  auto_resolved: 'กลับปกติเอง',
  resolved: 'ซ่อมแล้ว',
};

export const ACTION_LABEL = {
  opened: 'เปิดเหตุการณ์',
  reminder: 'แจ้งเตือนซ้ำ',
  auto_resolved: 'กลับสู่ปกติ (ระบบปิดอัตโนมัติ)',
  technician_requested: 'แจ้งช่าง',
  resolved: 'ซ่อมแล้ว',
  note: 'หมายเหตุ',
};

export const typeTitle = (t) => TYPE_TITLE[t] ?? t;
export const stateLabel = (s) => STATE_LABEL[s] ?? s;
