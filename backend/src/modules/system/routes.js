import { Router } from 'express';
import { z } from 'zod';
import path from 'node:path';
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

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;
const emptyBody = z.strictObject({});

// ok < 26 h, warning 26–48 h (or no backup yet), error > 48 h or the last run failed.
export function backupLevel({ at, error }, now) {
  if (error) return 'error';
  if (at == null) return 'warning';
  const age = now - at;
  if (age > 48 * HOUR_MS) return 'error';
  if (age > 26 * HOUR_MS) return 'warning';
  return 'ok';
}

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
    gateways: db.prepare(`SELECT g.id, g.topic, g.name, g.online, g.last_seen, c.set_at AS pw_set_at,
        (SELECT COUNT(*) FROM sensor_gateways sg JOIN sensors s ON s.id = sg.sensor_id
          WHERE sg.gateway_id = g.id AND sg.last_seen > ? AND s.deleted_at IS NULL) AS sensors_heard
      FROM gateways g LEFT JOIN gateway_credentials c ON c.gateway_id = g.id WHERE g.deleted_at IS NULL ORDER BY g.id`),
    gwRule: db.prepare("SELECT params FROM alert_rules WHERE rule_key = 'gateway_offline'"),
  };

  // The DB flag only flips on an MQTT LWT; if the broker itself dies no LWT arrives, so also treat a gateway
  // as offline once its last message is older than the gateway_offline rule (same threshold as the incident).
  function gatewaysNow() {
    let afterS = 180;
    try { const p = JSON.parse(q.gwRule.get()?.params ?? '{}'); if (Number.isFinite(p.after_s)) afterS = p.after_s; } catch { /* default */ }
    const now = clock.now();
    return q.gateways.all(now - DAY_MS).map(({ pw_set_at: pwSetAt, sensors_heard: sensorsHeard, ...g }) => {
      const stale = g.last_seen == null || now - g.last_seen > afterS * 1000;
      // version / IP of the last remote "Status" (t14), when the admin has asked for it since the server started
      const remote = getRuntime()?.gatewayCmd?.lastStatus?.(g.topic);
      // only whether an MQTT password exists, never the hash
      return {
        ...g, online: Boolean(g.online) && !stale, stale, sensorsHeard, mqtt: { hasPassword: pwSetAt != null, setAt: pwSetAt ?? null },
        ...(remote?.version && { firmware: remote.version }), ...(remote?.ip && { ip: remote.ip }),
      };
    });
  }

  // Only the file name leaves the server, never the folder path.
  function backupInfo(rt) {
    const b = rt.backup?.last?.();
    const info = {
      lastFile: b?.file ? path.basename(b.file) : null,
      lastAt: b?.at ?? null,
      count: b?.count ?? 0,
      error: b?.error ?? null,
      running: Boolean(b?.running),
    };
    return { ...info, level: backupLevel({ at: info.lastAt, error: info.error }, clock.now()) };
  }

  router.get('/system/status', ...staffUp, (req, res) => {
    const rt = getRuntime() ?? {};
    const mqtt = rt.ingest?.status?.();
    const tg = rt.notifier?.sender?.status?.();
    const settingsChat = settings.get('telegram_chat_id');
    res.json({
      startedAt: clock.now() - Math.round(process.uptime()) * 1000,
      mqtt: {
        connected: mqtt?.connected ?? false,
        lastMessageAt: mqtt?.lastMessageAt ?? null,
        received: mqtt?.received ?? 0,
        rejected: mqtt?.rejected ?? 0,
        invalid: mqtt?.invalid ?? 0,
      },
      gateways: gatewaysNow(),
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
        lastSentAt: tg?.lastSentAt ?? null,
        lastError: tg?.lastError ?? null,
      },
      backup: backupInfo(rt),
      snapshots: { count: rt.snapshots?.count?.() ?? 0 },
      uptimeS: Math.round(process.uptime()),
      version,
    });
  });

  // "Backup ตอนนี้": admin only (staff are read-only), one at a time, audited.
  router.post('/system/backup', requireAuth, requireRole('admin'), validate({ body: emptyBody }), async (req, res) => {
    const rt = getRuntime();
    if (!rt?.backup?.runNow) return res.status(503).json({ error: 'backup_unavailable' });
    const log = (action, detail) => audit.write({ userId: req.user.id, ip: req.ip ?? null, action, detail });
    try {
      const file = await rt.backup.runNow();
      log('system.backup', { file: path.basename(file) });
      res.json({ backup: backupInfo(rt) });
    } catch (err) {
      if (err.message === 'backup_running') return res.status(409).json({ error: 'backup_running' });
      log('system.backup_failed', { message: String(err.message).slice(0, 200) });
      res.status(500).json({ error: 'backup_failed', backup: backupInfo(rt) });
    }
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
