import { hashPassword, verifyPassword, BCRYPT_ROUNDS } from './password.js';
import { toPublic } from './users.js';

export const MAX_FAILED = 5;
export const LOCK_MS = 15 * 60 * 1000;

const FAIL = Object.freeze({ ok: false, error: 'invalid_credentials' });

export function createAuthService({ users, sessions, audit, now = Date.now, rounds = BCRYPT_ROUNDS }) {
  let dummyHash;
  const getDummyHash = () => (dummyHash ??= hashPassword('dummy-password-for-timing', rounds));

  function fail(userId, ip, username, reason) {
    audit.write({ userId, ip, action: 'auth.login_failed', detail: { username: String(username).trim().slice(0, 64), reason } });
    return { ...FAIL };
  }

  return {
    sessionTtlMs: sessions.ttlMs,
    async login(username, password, ip) {
      const user = users.findByUsername(username);
      if (!user) {
        await verifyPassword(password, await getDummyHash());
        return fail(null, ip, username, 'unknown_user');
      }

      const t = now();
      const locked = user.locked_until !== null && user.locked_until > t;
      const passwordOk = await verifyPassword(password, user.password_hash);

      if (locked) return fail(user.id, ip, username, 'locked');
      if (!user.active) return fail(user.id, ip, username, 'inactive');
      if (!passwordOk) {
        users.recordFailure(user.id, MAX_FAILED, t + LOCK_MS);
        return fail(user.id, ip, username, 'bad_password');
      }

      users.clearFailures(user.id);
      const session = sessions.create(user.id);
      audit.write({ userId: user.id, ip, action: 'auth.login_success' });
      return { ok: true, sessionId: session.id, user: toPublic(user) };
    },
    logout(sessionId) {
      sessions.destroy(sessionId);
    },
  };
}
