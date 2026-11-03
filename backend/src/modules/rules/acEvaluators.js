// Pure AC-zone evaluators, same shape as evaluators.js: (prev, input, params) => { state, signal, value? }.
// state.active is the sustained-condition flag the engine uses to group adjacent AC units.

const lowConfidence = (confidence, params) => confidence !== undefined && confidence !== null && confidence < params.min_confidence;

// Shared "diff stays >= delta for duration, back below clear_delta for clear_min" logic.
function sustained(prev, diff, p) {
  const s = { hot: 0, cool: 0, active: false, ...(prev ?? {}) };
  if (diff >= p.delta_c) { s.hot += 1; s.cool = 0; }
  else if (diff < p.clear_delta_c) { s.cool += 1; s.hot = 0; }
  else { s.hot = 0; s.cool = 0; }
  if (diff >= p.delta_c && s.hot >= p.duration_min) {
    s.active = true;
    return { state: s, signal: 'trigger', value: diff };
  }
  if (s.active && s.cool >= p.clear_min) {
    s.active = false;
    return { state: s, signal: 'clear', value: diff };
  }
  return { state: s, signal: s.active ? 'trigger' : null, value: diff };
}

const unchanged = (prev) => ({ state: { hot: 0, cool: 0, active: false, ...(prev ?? {}) }, signal: null });

export function acZoneHotter(prev, { est, confidence, othersMedian, withinOpenHours }, params) {
  if (!withinOpenHours || othersMedian === null || othersMedian === undefined || lowConfidence(confidence, params)) return unchanged(prev);
  return sustained(prev, est - othersMedian, params);
}

// baseline = mean est_temp around the same time of day on previous days; baselineDays = number of
// previous days that actually had data. Fewer than min_days -> not evaluated.
export function acBaselineDev(prev, { est, baseline, baselineDays, confidence }, params) {
  if (baseline === null || baseline === undefined || baselineDays < params.min_days || lowConfidence(confidence, params)) return unchanged(prev);
  return sustained(prev, est - baseline, params);
}

// Evaluated once per business day at open + after_open_min; clears as soon as est <= tempMax.
export function acSlowCooldown(prev, { est, othersMedian, tempMax, minutesSinceOpen, date, confidence }, params) {
  const s = { date: null, active: false, ...(prev ?? {}) };
  if (s.active) {
    if (est <= tempMax) {
      s.active = false;
      return { state: s, signal: 'clear', value: est };
    }
    return { state: s, signal: 'trigger', value: est };
  }
  if (minutesSinceOpen === params.after_open_min && s.date !== date && !lowConfidence(confidence, params)) {
    s.date = date;
    if (othersMedian !== null && othersMedian !== undefined && est > tempMax && othersMedian <= tempMax) {
      s.active = true;
      return { state: s, signal: 'trigger', value: est };
    }
  }
  return { state: s, signal: null };
}
