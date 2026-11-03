const DAY = 86400000;
const CHUNK = 5000;
const HOUR = 3600000;

export function createRetention({ db, clock }) {
  function purge(table, column, cutoff) {
    const stmt = db.prepare(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${column} < ? LIMIT ${CHUNK})`);
    let total = 0;
    for (;;) {
      const n = stmt.run(cutoff).changes;
      total += n;
      if (n < CHUNK) return total;
    }
  }

  let timer = null;
  const api = {
    runOnce() {
      const now = clock.now();
      return {
        raw: purge('readings_raw', 'ts', now - 30 * DAY),
        m1: purge('readings_1m', 'ts_min', now - 365 * DAY),
        est: purge('ac_estimates_1m', 'ts_min', now - 365 * DAY),
        sessions: purge('sessions', 'expires_at', now),
      };
    },
    start() {
      timer = clock.setInterval(() => api.runOnce(), HOUR);
    },
    stop() {
      if (timer !== null) clock.clearInterval(timer);
      timer = null;
    },
  };
  return api;
}
