const MAX_LIMIT = 500;

export function createAuditLog(db) {
  const insert = db.prepare('INSERT INTO audit_log(at, user_id, ip, action, detail) VALUES (?, ?, ?, ?, ?)');
  // LEFT JOIN users so staff (who may not list /api/users) still see who did what.
  const SEL = `SELECT a.id, a.at, a.user_id, a.ip, a.action, a.detail, u.username AS username, u.display_name AS display_name
    FROM audit_log a LEFT JOIN users u ON u.id = a.user_id`;
  const listStmt = db.prepare(`${SEL} ORDER BY a.id DESC LIMIT ?`);
  const listBeforeStmt = db.prepare(`${SEL} WHERE a.id < ? ORDER BY a.id DESC LIMIT ?`);

  return {
    write({ userId, ip, action, detail }) {
      insert.run(Date.now(), userId ?? null, ip ?? null, action, detail === undefined ? null : JSON.stringify(detail));
    },
    // `before` is an audit row id (exclusive) used for pagination.
    list({ limit, before }) {
      const n = Math.max(1, Math.min(Math.trunc(limit) || 1, MAX_LIMIT));
      const rows = before === undefined ? listStmt.all(n) : listBeforeStmt.all(before, n);
      return rows.map((r) => ({ ...r, detail: r.detail === null ? null : JSON.parse(r.detail) }));
    },
  };
}
