// Shared wording + helpers for calibration, so the calibration page, the sensor page and the sensor list say the same thing.

// The calibration page compares the sensor with what a reference thermometer ABSOLUTELY reads (error = sensor − reference).
export const REFERENCE_WARN_C = 5;
export const OFFSET_EXPLAIN = 'ระบบจะบวก/ลบค่านี้กับทุกค่าใหม่ของเซนเซอร์ (ค่าที่บันทึกไว้แล้วไม่ถูกคำนวณใหม่)';
export const RESET_LABEL = 'คืนค่าเป็นข้อมูลดิบ (offset 0)';

export const formatOffset = (v) => `${Number(v ?? 0).toFixed(2)} °C`;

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
