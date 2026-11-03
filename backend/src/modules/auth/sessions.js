import crypto from 'node:crypto';

export const SESSION_TTL_MS = 12 * 3600 * 1000;

export function createSessionsRepo(db, { ttlMs = SESSION_TTL_MS, now = Date.now } = {}) {
  const insert = db.prepare('INSERT INTO sessions(id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)');
  const select = db.prepare('SELECT user_id, expires_at FROM sessions WHERE id = ?');
  const del = db.prepare('DELETE FROM sessions WHERE id = ?');
  const delUser = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const delExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

  return {
    ttlMs,
    create(userId) {
      const id = crypto.randomBytes(32).toString('base64url');
      const t = now();
      const expiresAt = t + ttlMs;
      insert.run(id, userId, t, expiresAt);
      return { id, expiresAt };
    },
    get(id) {
      if (typeof id !== 'string' || !id) return null;
      const row = select.get(id);
      if (!row) return null;
      if (row.expires_at <= now()) {
        del.run(id);
        return null;
      }
      return { userId: row.user_id, expiresAt: row.expires_at };
    },
    destroy(id) {
      del.run(id);
    },
    destroyAllForUser(userId) {
      delUser.run(userId);
    },
    purgeExpired() {
      delExpired.run(now());
    },
  };
}
