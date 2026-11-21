// Pure rule evaluators: (prevState, input, params, ctx) => { state, signal: 'trigger'|'clear'|null, value? }
// `trigger` is emitted on every evaluation while the condition holds (the incidents service
// de-duplicates), `clear` only on the transition back to normal.

// `closed` (engine: the centre's opening hours say it is closed): nothing opens and the out-of-range counter starts over, so minutes
// before opening never add to minutes after it. An incident that is already open can still clear on in-range readings, but never
// emits a `trigger` while closed.
export function tempOutOfRange(prev, { avg, closed = false }, params, ctx) {
  const s = { out: 0, in: 0, active: false, ...(prev ?? {}) };
  if (avg === null || avg === undefined) return { state: s, signal: null };
  const outside = avg < ctx.tempMin || avg > ctx.tempMax;
  if (closed) {
    if (!s.active) { s.out = 0; s.in = 0; return { state: s, signal: null, value: avg }; }
    if (outside) { s.in = 0; return { state: s, signal: null, value: avg }; }
  }
  if (outside) { s.out += 1; s.in = 0; } else { s.in += 1; s.out = 0; }
  if (!closed && outside && s.out >= params.consecutive_min) {
    s.active = true;
    return { state: s, signal: 'trigger', value: avg, detail: { direction: avg > ctx.tempMax ? 'high' : 'low' } };
  }
  if (!outside && s.active && s.in >= params.consecutive_min) {
    s.active = false;
    return { state: s, signal: 'clear', value: avg };
  }
  return { state: s, signal: s.active && outside ? 'trigger' : null, value: avg };
}

// Offline evaluators also return `detail.offlineSince` (ms epoch when the current outage started) so the incident, the Telegram
// message and the incident page can say how long the device has been offline.
// A sensor that has NEVER reported (lastTs null) is still being installed: it counts as offline only once never_grace_min minutes
// have passed since `addedAt` (the moment it was added to the system); the incident then says "never reported" (detail.neverReported).
// An unknown addedAt (old row) counts as long past. A sensor that reported before uses after_s from its last reading as always.
// `holdOpen` (set by the engine: centre closed, server just started, the sensor's gateway is down) forbids OPENING a new incident;
// an incident that is already open is never held (and clearing always works).
// `since` (engine, optional): when the outage STARTED as the people should read it (last reading, or the opening time of the centre) —
// lastTs may be pushed later (the gateway just came back) only to delay the incident by after_s, and must not shorten the text.
export function sensorOffline(prev, { lastTs, now, addedAt, holdOpen = false, since = null }, params) {
  const s = { active: false, ...(prev ?? {}) };
  const never = lastTs === null || lastTs === undefined;
  const knownAdded = Number.isFinite(addedAt) && addedAt > 0;
  const silentMs = never ? (knownAdded ? now - addedAt : Infinity) : now - lastTs;
  const limitMs = never ? (params.never_grace_min ?? 60) * 60000 : params.after_s * 1000;
  const offline = silentMs > limitMs;
  let value = Number.isFinite(silentMs) ? Math.round(silentMs / 1000) : null;
  // the silence is continuous by construction (any reading resets lastTs), so after_s / never_grace_min is this rule's grace period
  const detail = { offlineSince: Number.isFinite(silentMs) ? (never ? addedAt : lastTs) : (s.since ?? now) };
  if (Number.isFinite(since) && since > 0 && since <= now) {
    detail.offlineSince = since;
    value = Math.round((now - since) / 1000);
  }
  if (never) detail.neverReported = true;
  if (offline) {
    if (holdOpen && !s.active) return { state: s, signal: null, value };
    s.active = true;
    s.since = detail.offlineSince;
    return { state: s, signal: 'trigger', value, detail };
  }
  if (s.active) {
    const since = s.since ?? null;
    s.active = false;
    s.since = null;
    return { state: s, signal: 'clear', value, detail: { offlineSince: since } };
  }
  return { state: s, signal: null, value };
}

// A gateway is offline when its LWT said so or it has been silent longer than after_s. An incident needs the outage to last
// CONTINUOUSLY for grace_s: coming back earlier resets the clock and signals nothing (not even a clear).
export function gatewayOffline(prev, { online, lastSeen, now, holdOpen = false }, params) {
  const s = { active: false, since: null, ...(prev ?? {}) };
  const noSeen = lastSeen === null || lastSeen === undefined;
  const stale = noSeen || now - lastSeen > params.after_s * 1000;
  if (!online || stale) {
    // held (centre closed / server just started): nothing opens and the grace clock starts over once the hold ends
    if (holdOpen && !s.active) { s.since = null; return { state: s, signal: null }; }
    // silent gateway: down since its last message; LWT "Offline": down since we noticed
    if (s.since == null) s.since = stale && !noSeen ? lastSeen : now;
    const downMs = now - s.since;
    if (s.active || downMs >= (params.grace_s ?? 0) * 1000) {
      s.active = true;
      return { state: s, signal: 'trigger', value: Math.round(downMs / 1000), detail: { offlineSince: s.since } };
    }
    return { state: s, signal: null };
  }
  const since = s.since;
  s.since = null;
  if (s.active) {
    s.active = false;
    return { state: s, signal: 'clear', value: since == null ? null : Math.round((now - since) / 1000), detail: { offlineSince: since } };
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
