// The base URL of the web (PUBLIC_BASE_URL) goes into every Telegram link ("ดูรายละเอียด: <url>/incidents/N"). When it points to
// this machine itself (localhost / 127.x / ::1) a phone cannot open those links.
export function isLocalBaseUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '0.0.0.0' || /^127\./.test(host);
  } catch {
    return false;
  }
}

// One short Thai warning, used in the Telegram test message (the web page words the same thing in its own box).
export const LOCAL_LINK_WARNING = '⚠️ ลิงก์ในข้อความแจ้งเตือนชี้ไปที่ localhost จึงเปิดจากมือถือไม่ได้ — ตั้ง PUBLIC_BASE_URL ใน .env เป็นที่อยู่ที่มือถือเข้าถึงได้ (เช่น http://<IP ของเครื่อง server>:5173) แล้วรีสตาร์ท';
