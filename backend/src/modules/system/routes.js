import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';

const epochMs = z.coerce.number().int().min(0).max(8.64e15);
const auditQuery = z
  .strictObject({
    before: z.coerce.number().int().optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
    action: z.string().min(1).max(64).optional(),
    user_id: z.coerce.number().int().min(1).optional(),
    from: epochMs.optional(),
    to: epochMs.optional(),
  })
  .refine((q) => q.from === undefined || q.to === undefined || q.from <= q.to, {
    message: 'from must be <= to',
    path: ['to'],
  });

const DAY_MS = 24 * 3600_000;

// `getRuntime` is late-bound: the runtime services only exist after startRuntime.
// Every runtime-backed field degrades to an "unavailable" value when it is not attached.
export function createSystemRoutes({ db, audit, settings, config, clock, getRuntime, version, requireAuth, requireRole }) {
  const router = Router();
  const staffUp = [requireAuth, requireRole('staff', 'admin')]; // read-only admin pages
  const q = {
    pageCount: db.prepare('PRAGMA page_count'),
    pageSize: db.prepare('PRAGMA page_size'),
    raw24h: db.prepare('SELECT COUNT(*) AS c FROM readings_raw WHERE ts > ?'),
    m1: db.prepare('SELECT COUNT(*) AS c FROM readings_1m'),
    gateways: db.prepare(`SELECT g.id, g.topic, g.name, g.online, g.last_seen, c.set_at AS pw_set_at FROM gateways g
      LEFT JOIN gateway_credentials c ON c.gateway_id = g.id WHERE g.retired_at IS NULL ORDER BY g.id`),
    retired: db.prepare('SELECT id, topic, name, last_seen, retired_at FROM gateways WHERE retired_at IS NOT NULL ORDER BY retired_at DESC, id DESC'),
    gwRule: db.prepare("SELECT params FROM alert_rules WHERE rule_key = 'gateway_offline'"),
  };

  // The DB flag only flips on an MQTT LWT; if the broker itself dies no LWT arrives, so also treat a gateway
  // as offline once its last message is older than the gateway_offline rule (same threshold as the incident).
  function gatewaysNow() {
    let afterS = 180;
    try { const p = JSON.parse(q.gwRule.get()?.params ?? '{}'); if (Number.isFinite(p.after_s)) afterS = p.after_s; } catch { /* default */ }
    const now = clock.now();
    return q.gateways.all().map(({ pw_set_at: pwSetAt, ...g }) => {
      const stale = g.last_seen == null || now - g.last_seen > afterS * 1000;
      // only whether an MQTT password exists, never the hash
      return { ...g, online: Boolean(g.online) && !stale, stale, mqtt: { hasPassword: pwSetAt != null, setAt: pwSetAt ?? null } };
    });
  }

  router.get('/system/status', ...staffUp, (req, res) => {
    const rt = getRuntime() ?? {};
    const mqtt = rt.ingest?.status?.();
    const backup = rt.backup?.last?.();
    const settingsChat = settings.get('telegram_chat_id');
    res.json({
      mqtt: {
        connected: mqtt?.connected ?? false,
        lastMessageAt: mqtt?.lastMessageAt ?? null,
        received: mqtt?.received ?? 0,
        rejected: mqtt?.rejected ?? 0,
        invalid: mqtt?.invalid ?? 0,
      },
      gateways: gatewaysNow(),
      retiredGateways: q.retired.all(),
      db: {
        sizeBytes: q.pageCount.get().page_count * q.pageSize.get().page_size,
        rawRows: q.raw24h.get(clock.now() - DAY_MS).c, // last 24 hours only
        m1Rows: q.m1.get().c,
      },
      storage: { pendingWrites: rt.rawWriter?.pending?.() ?? 0 },
      notifier: {
        pending: rt.notifier?.queue?.pendingCount?.() ?? 0,
        tokenConfigured: Boolean(config.telegramBotToken),
        chatConfigured: Boolean(settingsChat),
      },
      backup: { lastFile: backup?.file ?? null, lastAt: backup?.at ?? null },
      snapshots: { count: rt.snapshots?.count?.() ?? 0 },
      uptimeS: Math.round(process.uptime()),
      version,
    });
  });

  router.get('/audit', ...staffUp, validate({ query: auditQuery }), (req, res) => {
    const { limit, before, action, user_id: userId, from, to } = req.valid.query;
    res.json({ entries: audit.list({ limit: limit ?? 100, before, action, userId, from, to }) });
  });

  // Distinct actions / users that appear in the log, for the filter dropdowns.
  router.get('/audit/filters', ...staffUp, (req, res) => {
    res.json({ actions: audit.actions(), users: audit.users() });
  });

  return router;
}
