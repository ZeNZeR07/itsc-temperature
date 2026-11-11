import { ESTIMATE_NOT_ENOUGH, formatEstimate } from '../lib/format.js';

export const hasNoEstimate = (ac) => ac.est_temp === null || ac.est_temp === undefined || Number.isNaN(ac.est_temp);

// Text under/after an AC pin: '~24.2 °C' or '~ ข้อมูลไม่พอ'. An AC has no sensor of its own, so with no estimate (whatever the
// reason) the label is always the short '~ ข้อมูลไม่พอ' — never 'ไม่มีข้อมูล' (project rule); the long reason (`noDataReason`,
// e.g. no sensor online) is written once (heatmap note, cards, detail panel), never on every pin. A real estimate is never replaced.
export function acEstimateText(ac) {
  return hasNoEstimate(ac) ? ESTIMATE_NOT_ENOUGH : formatEstimate(ac.est_temp, ac.enough);
}
