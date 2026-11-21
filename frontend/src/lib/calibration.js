// Shared wording + helpers for calibration, so the calibration page, the sensor page and the sensor list say the same thing.

// The calibration page compares the sensor with what a reference thermometer ABSOLUTELY reads (error = sensor − reference).
export const REFERENCE_WARN_C = 5;
const NOT_RECALCULATED = '(ค่าที่บันทึกไว้แล้วไม่ถูกคำนวณใหม่)';
export const RESET_LABEL = 'คืนค่าเป็นข้อมูลดิบ (offset 0)';

// "offset" is the one name used everywhere; a positive value carries an explicit "+" ("+0.36 °C", "-0.40 °C", "0.00 °C").
export const formatOffset = (v) => {
  const n = Number(v ?? 0);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)} °C`;
};

// Plain-Thai sentence for what an offset does to every new reading of the sensor.
export function offsetExplain(v) {
  const n = Number(v ?? 0);
  if (n === 0) return `ระบบจะไม่ปรับค่าของเซนเซอร์ (ใช้ค่าที่อ่านได้โดยตรง) ${NOT_RECALCULATED}`;
  return `ระบบจะ${n > 0 ? 'บวก' : 'ลบ'} ${Math.abs(n).toFixed(2)} °C ให้ทุกค่าใหม่ของเซนเซอร์ ${NOT_RECALCULATED}`;
}

// offset ≠ 0 -> there is something to undo (the reset button)
export const hasOffset = (sensor) => Number(sensor?.offset_c ?? 0) !== 0;
// a sensor that went through calibration (a stale offset without calibrated_at still counts: it is applied to new readings)
export const isCalibrated = (sensor) => sensor?.calibrated_at != null || hasOffset(sensor);

// Yellow inline warning (typing is still allowed): the reference should be the thermometer's own reading, not a difference.
export function referenceWarning(reference, sensorTemp) {
  if (reference === '' || reference == null || sensorTemp == null) return null;
  const r = Number(reference);
  if (!Number.isFinite(r) || Math.abs(r - Number(sensorTemp)) <= REFERENCE_WARN_C) return null;
  return `ค่าห่างจากเซนเซอร์เกิน ${REFERENCE_WARN_C} °C — กรอกค่าที่อ่านได้จริง ไม่ใช่ผลต่าง?`;
}

// --- g8-calibration-flow ---
export const MIN_GAP_MIN = 5; // points must be at least this many minutes apart (the server enforces it too)
export const SPREAD_WARN_C = 0.3; // errors of the points spread wider than this -> readings not steady yet
export const OFFSET_WARN_C = 2; // |offset| above this is unusual
export const LIVE_AVG_LABEL = 'ค่าเฉลี่ยเซนเซอร์ 3 นาทีล่าสุด';

// m:ss for the "next point in" countdown (rounds up, so 0:00 only shows when the button is free)
export function formatCountdown(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

// Yellow warnings before "นำไปใช้" (applying is still allowed after a confirm). result = { suggestedOffset, spread } from the server.
export function applyWarnings(result) {
  const out = [];
  if (!result) return out;
  if (result.spread != null && result.spread > SPREAD_WARN_C) out.push('ค่ายังไม่นิ่ง — วางเครื่องวัดให้ติดเซนเซอร์แล้วรอเพิ่ม');
  if (result.suggestedOffset != null && Math.abs(result.suggestedOffset) > OFFSET_WARN_C) out.push('offset สูงผิดปกติ — ตรวจว่ากรอกค่าที่อ่านได้จริง');
  return out;
}

// "5 จุด · 25 นาที" for the history table (the span = first point to last point)
export function formatPointsSpan(count, spanMs) {
  if (!count) return 'ยังไม่มีจุด';
  if (count === 1 || !spanMs) return `${count} จุด`;
  if (spanMs < 60_000) return `${count} จุด · ไม่ถึง 1 นาที`;
  const min = Math.round(spanMs / 60_000);
  const span = min >= 60 ? `${Math.floor(min / 60)} ชม.${min % 60 ? ` ${min % 60} นาที` : ''}` : `${min} นาที`;
  return `${count} จุด · ${span}`;
}

// "±0.15 °C" (half the spread of the points' errors) or "-" when there are fewer than 2 points
export const formatSwing = (v) => (v == null ? '-' : `±${Number(v).toFixed(2)} °C`);
