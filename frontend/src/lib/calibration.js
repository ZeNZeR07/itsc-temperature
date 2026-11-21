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
