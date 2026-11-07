import { formatEstimate } from '../lib/format.js';

// Text under/after an AC pin: '~24.2 °C', '~ ข้อมูลไม่พอ', or — when there is no estimate at all and we know why — the reason
// (e.g. 'ห้องนี้ยังไม่มีเซนเซอร์') instead of a bare 'ไม่มีข้อมูล'. A real estimate is never replaced.
export function acEstimateText(ac, noDataReason = null) {
  const none = ac.est_temp === null || ac.est_temp === undefined || Number.isNaN(ac.est_temp);
  return none && noDataReason ? noDataReason : formatEstimate(ac.est_temp, ac.enough);
}
