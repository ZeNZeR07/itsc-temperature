// Can this browser flash / configure an ESP32 over USB? (Web Serial = Chrome or Edge on a computer, on HTTPS or localhost.)
export function detectInstallSupport({ nav = globalThis.navigator, isSecureContext = globalThis.isSecureContext } = {}) {
  const ok = { ok: true, code: null, message: null };
  if (!isSecureContext) {
    return {
      ok: false,
      code: 'insecure',
      message: 'หน้านี้ต้องเปิดผ่าน HTTPS หรือ localhost เท่านั้น เบราว์เซอร์จึงจะยอมให้เข้าถึงพอร์ต USB — เปิดระบบด้วยที่อยู่ https://… หรือเปิดจากเครื่องที่ติดตั้งระบบด้วย http://localhost',
    };
  }
  if (/Android|iPhone|iPad|iPod/i.test(nav?.userAgent ?? '')) {
    return { ok: false, code: 'mobile', message: 'การแฟลช/ตั้งค่าผ่าน USB ทำจากมือถือหรือแท็บเล็ตไม่ได้ — ใช้คอมพิวเตอร์ (Windows, macOS, Linux) ที่เปิดด้วย Chrome หรือ Edge' };
  }
  if (!nav || !('serial' in nav)) {
    return { ok: false, code: 'no_serial', message: 'เบราว์เซอร์นี้ไม่รองรับการเชื่อมต่อพอร์ต USB (Web Serial) — ใช้ Google Chrome หรือ Microsoft Edge บนคอมพิวเตอร์ (Firefox และ Safari ใช้ไม่ได้)' };
  }
  return ok;
}
