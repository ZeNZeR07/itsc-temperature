// Pure rule evaluators: (prevState, input, params, ctx) => { state, signal: 'trigger'|'clear'|null, value? }
// `trigger` is emitted on every evaluation while the condition holds (the incidents service
// de-duplicates), `clear` only on the transition back to normal.

export function tempOutOfRange(prev, { avg }, params, ctx) {
  const s = { out: 0, in: 0, active: false, ...(prev ?? {}) };
  if (avg === null || avg === undefined) return { state: s, signal: null };
  const outside = avg < ctx.tempMin || avg > ctx.tempMax;
  if (outside) { s.out += 1; s.in = 0; } else { s.in += 1; s.out = 0; }
  if (outside && s.out >= params.consecutive_min) {
    s.active = true;
    return { state: s, signal: 'trigger', value: avg };
  }
  if (!outside && s.active && s.in >= params.consecutive_min) {
    s.active = false;
    return { state: s, signal: 'clear', value: avg };
  }
  return { state: s, signal: s.active && outside ? 'trigger' : null, value: avg };
}

export function sensorOffline(prev, { lastTs, now }, params) {
  const s = { active: false, ...(prev ?? {}) };
  const silentMs = lastTs === null || lastTs === undefined ? Infinity : now - lastTs;
  const offline = silentMs > params.after_s * 1000;
  const value = Number.isFinite(silentMs) ? Math.round(silentMs / 1000) : null;
  if (offline) {
    s.active = true;
    return { state: s, signal: 'trigger', value };
  }
  if (s.active) {
    s.active = false;
    return { state: s, signal: 'clear', value };
  }
  return { state: s, signal: null, value };
}

export function gatewayOffline(prev, { online, lastSeen, now }, params) {
  const s = { active: false, ...(prev ?? {}) };
  const stale = lastSeen === null || lastSeen === undefined || now - lastSeen > params.after_s * 1000;
  const offline = !online || stale;
  if (offline) {
    s.active = true;
    return { state: s, signal: 'trigger', value: lastSeen == null ? null : Math.round((now - lastSeen) / 1000) };
  }
  if (s.active) {
    s.active = false;
    return { state: s, signal: 'clear' };
  }
  return { state: s, signal: null };
}

export function lowBattery(prev, { battery }, params) {
  const s = { active: false, ...(prev ?? {}) };
  if (battery === null || battery === undefined) return { state: s, signal: null };
  if (battery < params.below_pct) {
    s.active = true;
    return { state: s, signal: 'trigger', value: battery };
  }
  if (s.active && battery >= params.clear_pct) {
    s.active = false;
    return { state: s, signal: 'clear', value: battery };
  }
  // between below_pct and clear_pct while active: hysteresis, keep the incident
  return { state: s, signal: s.active ? 'trigger' : null, value: battery };
}
