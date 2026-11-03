import { hashPassword, BCRYPT_ROUNDS } from './password.js';

const normalize = (u) => String(u).trim().toLowerCase();

export function toPublic(row) {
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role, active: row.active === 1 };
}

export function createUsersRepo(db, { rounds = BCRYPT_ROUNDS } = {}) {
  const byUsername = db.prepare('SELECT * FROM users WHERE username = ?');
  const byId = db.prepare('SELECT * FROM users WHERE id = ?');
  const insert = db.prepare(
    'INSERT INTO users(username, display_name, password_hash, role, active) VALUES (?, ?, ?, ?, 1)',
  );
  const listAll = db.prepare('SELECT * FROM users ORDER BY id');
  const countAll = db.prepare('SELECT COUNT(*) AS c FROM users');

  return {
    // Internal row (includes password_hash, failed_logins, locked_until): for the auth service only.
    findByUsername(u) {
      return byUsername.get(normalize(u));
    },
    findById(id) {
      return byId.get(id);
    },
    async create({ username, displayName, password, role }) {
      const hash = await hashPassword(password, rounds);
      const info = insert.run(normalize(username), displayName, hash, role);
      return toPublic(byId.get(info.lastInsertRowid));
    },
    async update(id, { displayName, role, active, password }) {
      const sets = [];
      const vals = [];
      if (displayName !== undefined) { sets.push('display_name = ?'); vals.push(displayName); }
      if (role !== undefined) { sets.push('role = ?'); vals.push(role); }
      if (active !== undefined) { sets.push('active = ?'); vals.push(active ? 1 : 0); }
      if (password !== undefined) {
        sets.push('password_hash = ?', 'failed_logins = 0', 'locked_until = NULL');
        vals.push(await hashPassword(password, rounds));
      }
      if (sets.length) db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
      const row = byId.get(id);
      return row ? toPublic(row) : null;
    },
    // Atomic: bump failed_logins; at `max` failures lock until `lockUntil` and restart the counter.
    recordFailure(id, max, lockUntil) {
      db.prepare(
        `UPDATE users SET
           locked_until = CASE WHEN failed_logins + 1 >= ? THEN ? ELSE locked_until END,
           failed_logins = CASE WHEN failed_logins + 1 >= ? THEN 0 ELSE failed_logins + 1 END
         WHERE id = ?`,
      ).run(max, lockUntil, max, id);
    },
    clearFailures(id) {
      db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(id);
    },
    list() {
      return listAll.all().map(toPublic);
    },
    count() {
      return countAll.get().c;
    },
  };
}
