import Database from 'better-sqlite3';
import { createMqttAuthenticator } from './authenticator.js';
import { canPublish, canSubscribe } from './acl.js';

// Auth for the bundled dev broker (and any Node broker) straight from the app's sqlite file: gateway password hashes are read
// on every connect through a read-only handle, so "สร้างรหัสผ่านใหม่" in the admin page applies to the next connection.
// Returns { authenticate, canPublish, canSubscribe, close }.
export function createDbMqttAuth({ dbPath, backendUser, backendPassword }) {
  let db = null;
  let stmt = null;
  const lookupHash = (topic) => {
    try {
      if (!stmt) {
        db = new Database(dbPath, { readonly: true, fileMustExist: true });
        stmt = db.prepare('SELECT c.password_hash AS hash, c.pending_hash AS pending FROM gateway_credentials c JOIN gateways g ON g.id = c.gateway_id WHERE g.topic = ?');
      }
      const r = stmt.get(topic);
      return r ? [r.hash, r.pending].filter(Boolean) : null;
    } catch {
      // database or table not there yet (before the first migration): nobody but the backend gets in
      db?.close();
      db = null;
      stmt = null;
      return null;
    }
  };
  // The one write this module does: the first login with a pending password makes it the current one (a short-lived writable handle).
  const promote = (topic) => {
    let w = null;
    try {
      w = new Database(dbPath, { fileMustExist: true, timeout: 3000 });
      const now = Date.now();
      w.prepare(`UPDATE gateway_credentials SET password_hash = pending_hash, set_at = ?, promoted_at = ?, pending_hash = NULL, pending_at = NULL, pending_exported_at = NULL
        WHERE pending_hash IS NOT NULL AND gateway_id = (SELECT id FROM gateways WHERE topic = ? AND deleted_at IS NULL)`).run(now, now, topic);
    } catch { /* locked or not migrated yet: the backend promotes it when the gateway shows up Online after the export */ } finally { w?.close(); }
  };
  const backend = backendUser && backendPassword ? { username: backendUser, password: backendPassword } : null;
  return {
    ...createMqttAuthenticator({ lookupHash, backend, onPendingMatch: promote }),
    canPublish,
    canSubscribe,
    close() { db?.close(); db = null; stmt = null; },
  };
}
