const MAX_LIMIT = 500;

export function createAuditLog(db) {
  const insert = db.prepare('INSERT INTO audit_log(at, user_id, ip, action, detail) VALUES (?, ?, ?, ?, ?)');
  const listStmt = db.prepare('SELECT id, at, user_id, ip, action, detail FROM audit_log ORDER BY id DESC LIMIT ?');
  const listBeforeStmt = db.prepare(
    'SELECT id, at, user_id, ip, action, detail FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?',
  );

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
