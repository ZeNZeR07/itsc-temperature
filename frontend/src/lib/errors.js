const MESSAGES = {
  out_of_room: 'พิกัดอยู่นอกขอบเขตห้อง',
  sensor_needs_room: 'ต้องเลือกห้องก่อนเปิดใช้เซนเซอร์',
  room_not_found: 'ไม่พบห้องที่เลือก',
  not_found: 'ไม่พบข้อมูล',
  room_archived: 'ศูนย์นี้ถูกลบแล้ว',
  already_archived: 'ศูนย์นี้ถูกลบไปแล้ว',
  cannot_modify_self: 'ไม่สามารถเปลี่ยนสิทธิ์หรือปิดบัญชีของตัวเองได้',
  username_taken: 'ชื่อผู้ใช้นี้ถูกใช้แล้ว',
  validation_error: 'ข้อมูลที่กรอกไม่ถูกต้อง',
  forbidden: 'ไม่มีสิทธิ์ดำเนินการ',
  invalid_transition: 'ไม่สามารถทำรายการนี้ในสถานะปัจจุบัน',
  not_enough_points: 'ต้องมีค่า reference อย่างน้อย 5 จุด',
  no_sensor_data: 'ไม่พบข้อมูลจากเซนเซอร์ในช่วงเวลานี้',
  ac_wall_required: 'แอร์ติดผนังต้องอยู่ชิดผนังห้อง',
  invalid_mount_height: 'ความสูงจากพื้นต้องอยู่ระหว่าง 0.3 ม. ถึงความสูงห้อง',
  invalid_facing: 'ทิศทางลมของแอร์ติดผนังต้องหันเข้าห้อง',
  too_soon: 'แต่ละจุดต้องห่างกันอย่างน้อย 5 นาที',
  session_not_open: 'รอบสอบเทียบนี้ปิดไปแล้ว',
  no_reply: 'gateway ไม่ตอบภายในเวลาที่กำหนด — gateway อาจออฟไลน์',
  rate_limited: 'ส่งคำสั่งถี่เกินไป รอสักครู่แล้วลองใหม่',
  unavailable: 'ระบบยังไม่ได้เชื่อมต่อ MQTT broker',
  firmware_missing: 'ยังไม่มีไฟล์ firmware บนเซิร์ฟเวอร์',
};

// Turns an ApiError (or anything thrown) into a Thai message.
export function errorMessage(err) {
  if (err?.thai) return err.thai;
  const code = err?.body?.error;
  if (code === 'too_soon' && err.body.message) return err.body.message; // says how long is left
  if (code && MESSAGES[code]) return MESSAGES[code];
  return 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง';
}
