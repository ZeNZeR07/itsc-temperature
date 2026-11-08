export function createNotificationQueue({ db, clock }) {
  const q = {
    insert: db.prepare('INSERT INTO notification_queue(incident_id, text, created_at, attempts, next_attempt_at) VALUES (?, ?, ?, 0, ?)'),
    due: db.prepare('SELECT * FROM notification_queue WHERE sent_at IS NULL AND next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT 1'),
    sent: db.prepare('UPDATE notification_queue SET sent_at = ? WHERE id = ?'),
    failed: db.prepare('UPDATE notification_queue SET attempts = attempts + 1, next_attempt_at = ? WHERE id = ?'),
    pending: db.prepare('SELECT COUNT(*) AS c FROM notification_queue WHERE sent_at IS NULL'),
    lastSent: db.prepare('SELECT MAX(sent_at) AS at FROM notification_queue'),
  };
  return {
    enqueue(incidentId, text) {
      const now = clock.now();
      return Number(q.insert.run(incidentId, text, now, now).lastInsertRowid);
    },
    nextDue: () => q.due.get(clock.now()) ?? null,
    markSent: (id) => { q.sent.run(clock.now(), id); },
    markFailed: (id, retryAfterMs) => { q.failed.run(clock.now() + retryAfterMs, id); },
    pendingCount: () => q.pending.get().c,
    // newest send time in the table: survives a restart (the sender keeps its own copy only in memory)
    lastSentAt: () => q.lastSent.get().at ?? null,
  };
}
