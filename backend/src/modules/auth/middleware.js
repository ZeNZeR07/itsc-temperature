import { toPublic } from './users.js';

export function createAuthMiddleware({ users, sessions }) {
  function requireAuth(req, res, next) {
    const session = sessions.get(req.cookies?.sid);
    const row = session ? users.findById(session.userId) : null;
    if (!row || !row.active) return res.status(401).json({ error: 'unauthenticated' });
    req.user = toPublic(row);
    req.sessionId = req.cookies.sid;
    next();
  }

  // Fail-closed: no roles listed means nobody passes.
  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
      next();
    };
  }

  return { requireAuth, requireRole };
}
