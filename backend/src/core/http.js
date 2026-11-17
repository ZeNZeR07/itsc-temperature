const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

// Validates req.body / req.query / req.params with zod. Parsed values land in req.valid.{body,query,params}
// (req.query is a read-only getter in Express 5, so it cannot be reassigned).
export function validate({ body, query, params } = {}) {
  return (req, res, next) => {
    const valid = {};
    const issues = [];
    for (const [key, schema] of [['body', body], ['query', query], ['params', params]]) {
      if (!schema) continue;
      const r = schema.safeParse(req[key]);
      if (r.success) valid[key] = r.data;
      else issues.push(...r.error.issues.map((i) => ({ in: key, path: i.path.join('.'), message: i.message })));
    }
    if (issues.length) return res.status(400).json({ error: 'validation_error', issues });
    req.valid = valid;
    next();
  };
}

// CSRF guard for state-changing requests. Allowed: the configured public origin, or a same-origin request (the
// Origin's host equals the Host the browser used), so the web works when opened by LAN / hotspot / Tailscale IP.
// A page on another site has a different Origin host than our Host header, so it is still refused.
export function requireOrigin(publicBaseUrl) {
  const allowed = new URL(publicBaseUrl).origin;
  const sameHost = (origin, host) => {
    if (!host) return false;
    try { return new URL(origin).host === host; } catch { return false; }
  };
  return (req, res, next) => {
    const origin = req.get('Origin');
    if (MUTATING.has(req.method) && origin !== undefined && origin !== allowed && !sameHost(origin, req.get('Host'))) {
      return res.status(403).json({ error: 'forbidden_origin' });
    }
    next();
  };
}

export function notFound(req, res) {
  res.status(404).json({ error: 'not_found' });
}

export function createErrorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large' });
    logger.error({ err }, 'unhandled error');
    res.status(500).json({ error: 'internal_error' });
  };
}
