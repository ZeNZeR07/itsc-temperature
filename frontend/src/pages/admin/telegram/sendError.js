// Thai text for the reason a Telegram send failed (test message, daily-summary test).
const SEND_ERRORS = {
  token_missing: 'ยังไม่ได้ตั้งค่า token ของบอท (TELEGRAM_BOT_TOKEN ใน .env)',
  chat_id_missing: 'ยังไม่ได้ตั้ง Chat ID — กรอกแล้วกดบันทึกก่อน',
  network_error: 'เชื่อมต่อ Telegram ไม่ได้ ตรวจสอบอินเทอร์เน็ตของเซิร์ฟเวอร์',
  notifier_not_running: 'ระบบส่งข้อความยังไม่ทำงาน ลองใหม่อีกครั้งในอีกสักครู่',
};

export function sendErrorText(code) {
  if (!code) return 'ไม่ทราบสาเหตุ';
  if (SEND_ERRORS[code]) return SEND_ERRORS[code];
  if (/chat not found/i.test(code)) return `ไม่พบกลุ่มนี้ ตรวจสอบ Chat ID และเพิ่มบอทเข้ากลุ่มก่อน (${code})`;
  if (/bot was kicked|not a member|forbidden/i.test(code)) return `บอทไม่ได้อยู่ในกลุ่มหรือถูกนำออก (${code})`;
  return code;
}

// Same rule as the API (notifier/routes.js): numeric id (groups are negative) or @channelname; empty clears it.
export const CHAT_ID_RE = /^(-?\d{1,20}|@[A-Za-z0-9_]{5,64})$/;
export const CHAT_ID_INVALID = 'Chat ID ต้องเป็นตัวเลข (กลุ่มมักขึ้นต้นด้วย -100) หรือ @ชื่อช่อง';
