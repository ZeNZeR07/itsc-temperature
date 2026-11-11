import { ESTIMATE_NOT_ENOUGH, formatEstimate } from '../lib/format.js';

export const hasNoEstimate = (ac) => ac.est_temp === null || ac.est_temp === undefined || Number.isNaN(ac.est_temp);

// Text under/after an AC pin: '~24.2 °C', '~ ข้อมูลไม่พอ', or 'ไม่มีข้อมูล'. When there is no estimate and we know WHY
// (`noDataReason`, e.g. no sensor online) the label stays the short '~ ข้อมูลไม่พอ': the long reason is written once
// (heatmap note, cards, detail panel), never on every pin. A real estimate is never replaced.
export function acEstimateText(ac, noDataReason = null) {
  return hasNoEstimate(ac) && noDataReason ? ESTIMATE_NOT_ENOUGH : formatEstimate(ac.est_temp, ac.enough);
}
