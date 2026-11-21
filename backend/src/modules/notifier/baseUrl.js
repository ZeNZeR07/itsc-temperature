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

// The address the links in the messages start with: the one chosen on the Telegram page (setting link_base_url), else PUBLIC_BASE_URL.
// PUBLIC_BASE_URL itself stays what the origin check of the API uses (core/http.js): choosing a link address never loosens it.
export const effectiveBaseUrl = (settings, config) => settings.get('link_base_url') || config.publicBaseUrl || '';

// One short Thai warning, used in the Telegram test message (the web page words the same thing in its own box).
export const LOCAL_LINK_WARNING = '⚠️ ลิงก์ในข้อความแจ้งเตือนชี้ไปที่ localhost จึงเปิดจากมือถือไม่ได้ — เลือกที่อยู่เว็บที่มือถือเข้าถึงได้ในหน้า Telegram (ที่อยู่เว็บสำหรับลิงก์ในข้อความ)';
