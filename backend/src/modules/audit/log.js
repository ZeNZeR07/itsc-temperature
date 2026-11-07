const MAX_LIMIT = 500;

export function createAuditLog(db) {
  const insert = db.prepare('INSERT INTO audit_log(at, user_id, ip, action, detail) VALUES (?, ?, ?, ?, ?)');
  // LEFT JOIN users so staff (who may not list /api/users) still see who did what.
  const SEL = `SELECT a.id, a.at, a.user_id, a.ip, a.action, a.detail, u.username AS username, u.display_name AS display_name
    FROM audit_log a LEFT JOIN users u ON u.id = a.user_id`;
  const actionsStmt = db.prepare('SELECT DISTINCT action FROM audit_log ORDER BY action');
  const usersStmt = db.prepare(`SELECT DISTINCT u.id AS id, u.username AS username, u.display_name AS display_name
    FROM audit_log a JOIN users u ON u.id = a.user_id ORDER BY u.username`);

  return {
    write({ userId, ip, action, detail }) {
      insert.run(Date.now(), userId ?? null, ip ?? null, action, detail === undefined ? null : JSON.stringify(detail));
    },
    // `before` is an audit row id (exclusive) used for pagination. Optional filters (all ANDed):
    // action (exact), userId, from / to (epoch ms, inclusive). Values are always bound parameters.
    list({ limit, before, action, userId, from, to }) {
      const n = Math.max(1, Math.min(Math.trunc(limit) || 1, MAX_LIMIT));
      const where = [];
      const args = [];
      if (before !== undefined) { where.push('a.id < ?'); args.push(before); }
      if (action !== undefined) { where.push('a.action = ?'); args.push(action); }
      if (userId !== undefined) { where.push('a.user_id = ?'); args.push(userId); }
      if (from !== undefined) { where.push('a.at >= ?'); args.push(from); }
      if (to !== undefined) { where.push('a.at <= ?'); args.push(to); }
      const sql = `${SEL}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY a.id DESC LIMIT ?`;
      const rows = db.prepare(sql).all(...args, n);
      return rows.map((r) => ({ ...r, detail: r.detail === null ? null : JSON.parse(r.detail) }));
    },
    // Values for the filter dropdowns on the audit page.
    actions() {
      return actionsStmt.all().map((r) => r.action);
    },
    users() {
      return usersStmt.all();
    },
  };
}
