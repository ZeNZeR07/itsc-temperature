// Telegram rate limit per target (t21-flap-protection): the first message of a window goes out at once; everything else for the same
// target (and group: the key the caller passes carries it) inside the window is held and, when the window ends, sent as ONE message (the held message itself when it is only one,
// otherwise a "หลุด/กลับมา N ครั้ง" summary). State is in memory: a restart forgets held messages (the incident page keeps the history).
export function createNotifyThrottle({ clock, send, summarize }) {
  // drops = how many drops (kind opened / reopened) the current window has seen, including the one already sent at its start
  const states = new Map(); // key -> { lastSentAt, held: [{ kind, text, incidentId }], timer, windowMs, drops }
  const isDrop = (ev) => ev.kind === 'opened' || ev.kind === 'reopened';

  function flush(key) {
    const st = states.get(key);
    if (!st) return;
    st.timer = null;
    if (!st.held.length) return;
    const held = st.held;
    const drops = st.drops;
    st.held = [];
    st.drops = 0; // a new window starts now
    st.lastSentAt = clock.now();
    const last = held.at(-1);
    send(last.incidentId, held.length === 1 ? last.text : summarize(held, st.windowMs, drops), last.dest);
  }

  return {
    // windowMs <= 0 -> not limited
    submit(key, ev, windowMs) {
      if (!(windowMs > 0)) { send(ev.incidentId, ev.text, ev.dest); return; }
      const now = clock.now();
      const st = states.get(key) ?? { lastSentAt: null, held: [], timer: null, windowMs, drops: 0 };
      states.set(key, st);
      st.windowMs = windowMs;
      if (st.held.length === 0 && (st.lastSentAt === null || now - st.lastSentAt >= windowMs)) {
        st.lastSentAt = now;
        st.drops = isDrop(ev) ? 1 : 0;
        send(ev.incidentId, ev.text, ev.dest);
        return;
      }
      if (isDrop(ev)) st.drops += 1;
      st.held.push(ev);
      if (st.timer === null) st.timer = clock.setTimeout(() => flush(key), Math.max(0, st.lastSentAt + windowMs - now));
    },
    stop() {
      for (const st of states.values()) if (st.timer !== null) clock.clearTimeout(st.timer);
      states.clear();
    },
  };
}
