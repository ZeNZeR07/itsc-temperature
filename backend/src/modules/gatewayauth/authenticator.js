import crypto from 'node:crypto';
import { verifyMqttPassword } from './password.js';

const NAME = /^[A-Za-z0-9_-]{1,64}$/;
const digest = (v) => crypto.createHash('sha256').update(v).digest();

// lookupHash(username) -> stored gateway hash (or an array of them: current + pending password) | null (read on every connect, so a regenerated password applies to the next
// connection). backend = { username, password } of the ingest client from .env, or null. Returns { kind, name } or null.
// onPendingMatch(username) is called when the PENDING password (the second hash) was the one that logged in: the gateway has taken the new
// password, so the caller makes it the current one.
export function createMqttAuthenticator({ lookupHash, backend = null, onPendingMatch = null }) {
  return {
    authenticate(username, password) {
      if (typeof username !== 'string' || !NAME.test(username) || password === undefined || password === null) return null;
      const pw = Buffer.isBuffer(password) ? password : Buffer.from(String(password));
      if (backend?.username && username === backend.username) {
        // the backend's name is reserved: it always uses the configured password, never a gateway row
        const ok = backend.password ? crypto.timingSafeEqual(digest(pw), digest(backend.password)) : false;
        return ok ? { kind: 'backend', name: username } : null;
      }
      const stored = lookupHash(username);
      const hashes = Array.isArray(stored) ? stored : [stored];
      const index = hashes.findIndex((h) => h && verifyMqttPassword(pw, h));
      if (index < 0) return null;
      if (index > 0 && onPendingMatch) {
        try { onPendingMatch(username); } catch { /* the login itself is fine; the backend promotes later */ }
      }
      return { kind: 'gateway', name: username };
    },
  };
}
