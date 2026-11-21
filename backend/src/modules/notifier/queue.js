// One incident (= one target) never has more than this many unsent messages: the oldest are dropped.
export const MAX_UNSENT_PER_INCIDENT = 20;

// Which Telegram group a row is for lives in its text (the table has no column for it and the deploy copies no migration):
// an admin-group row starts with this marker, every other row (also every row queued before the second group existed) is the main group's.
const ADMIN_MARK = '\u0001admin\u0001';
const decode = (row) => (row.text.startsWith(ADMIN_MARK) ? { ...row, dest: 'admin', text: row.text.slice(ADMIN_MARK.length) } : { ...row, dest: 'main' });
// rows looked at when the first due row cannot be sent (its group is not set): the others must not wait behind it
const SCAN = 50;

export function createNotificationQueue({ db, clock }) {
  const q = {
    insert: db.prepare('INSERT INTO notification_queue(incident_id, text, created_at, attempts, next_attempt_at) VALUES (?, ?, ?, 0, ?)'),
    due: db.prepare(`SELECT * FROM notification_queue WHERE sent_at IS NULL AND next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT ${SCAN}`),
    sent: db.prepare('UPDATE notification_queue SET sent_at = ? WHERE id = ?'),
    failed: db.prepare('UPDATE notification_queue SET attempts = attempts + 1, next_attempt_at = ? WHERE id = ?'),
    pending: db.prepare('SELECT COUNT(*) AS c FROM notification_queue WHERE sent_at IS NULL'),
    lastSent: db.prepare('SELECT MAX(sent_at) AS at FROM notification_queue'),
    trim: db.prepare(`DELETE FROM notification_queue WHERE incident_id = ? AND sent_at IS NULL AND id NOT IN
      (SELECT id FROM notification_queue WHERE incident_id = ? AND sent_at IS NULL ORDER BY id DESC LIMIT ?)`),
  };
  return {
    // dest: 'main' (กลุ่มหลัก) | 'admin' (กลุ่มผู้ดูแลระบบ)
    enqueue(incidentId, text, dest = 'main') {
      const now = clock.now();
      const id = Number(q.insert.run(incidentId, dest === 'admin' ? ADMIN_MARK + text : text, now, now).lastInsertRowid);
      if (incidentId != null) q.trim.run(incidentId, incidentId, MAX_UNSENT_PER_INCIDENT);
      return id;
    },
    // first due row (with .dest) whose group `canSend(dest)` accepts (default: any)
    nextDue(canSend = () => true) {
      for (const r of q.due.all(clock.now())) {
        const row = decode(r);
        if (canSend(row.dest)) return row;
      }
      return null;
    },
    markSent: (id) => { q.sent.run(clock.now(), id); },
    markFailed: (id, retryAfterMs) => { q.failed.run(clock.now() + retryAfterMs, id); },
    pendingCount: () => q.pending.get().c,
    // newest send time in the table: survives a restart (the sender keeps its own copy only in memory)
    lastSentAt: () => q.lastSent.get().at ?? null,
  };
}
