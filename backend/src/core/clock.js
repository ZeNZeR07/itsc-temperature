// Injectable clock: { now, setInterval, clearInterval, setTimeout, clearTimeout }.
export const systemClock = {
  now: () => Date.now(),
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (h) => globalThis.clearInterval(h),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h),
};

export function createFakeClock(startMs = 0) {
  let current = startMs;
  let seq = 0;
  const timers = new Map(); // id -> { at, fn, every }

  function add(fn, ms, every) {
    const id = ++seq;
    timers.set(id, { at: current + Math.max(ms, 0), fn, every, id });
    return id;
  }
  const remove = (id) => { timers.delete(id); };

  async function advance(ms) {
    const target = current + ms;
    for (;;) {
      let next = null;
      for (const t of timers.values()) {
        if (t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
      }
      if (!next) break;
      current = Math.max(current, next.at);
      if (next.every) next.at += next.every;
      else timers.delete(next.id);
      try {
        await next.fn();
      } catch (err) {
        console.error('fake clock timer threw:', err);
      }
    }
    current = target;
  }

  return {
    now: () => current,
    setInterval: (fn, ms) => add(fn, ms, ms),
    clearInterval: remove,
    setTimeout: (fn, ms) => add(fn, ms, 0),
    clearTimeout: remove,
    advance,
  };
}
