// Why an AC has no usable temperature estimate (reason codes come from GET /api/ac-units/:id/stats).
export const AC_REASON = {
  no_sensors: 'ห้องนี้ยังไม่มีเซนเซอร์',
  no_online_sensors: 'ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์',
  no_estimate: 'ยังไม่มีค่าประมาณล่าสุด (รอข้อมูลรอบถัดไป)',
  too_far: 'เซนเซอร์ที่ออนไลน์อยู่ไกลจากแอร์นี้เกินไป',
};

export const reasonText = (code) => AC_REASON[code] ?? null;

// Room-level reason from /api/readings/latest sensors, used where a room shows no data at all (AC labels, heatmap note).
// null when at least one placed sensor is online (then the gap is something else, e.g. waiting for the next estimate).
export function roomNoDataReason(sensors) {
  const placed = sensors.filter((s) => s.state === 'active' && s.x_m != null && s.y_m != null);
  if (!placed.length) return AC_REASON.no_sensors;
  if (!placed.some((s) => s.online)) return AC_REASON.no_online_sensors;
  return null;
}
