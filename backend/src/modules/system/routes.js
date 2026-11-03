import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';

const auditQuery = z.strictObject({
  before: z.coerce.number().int().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const DAY_MS = 24 * 3600_000;

// `getRuntime` is late-bound: the runtime services only exist after startRuntime.
// Every runtime-backed field degrades to an "unavailable" value when it is not attached.
export function createSystemRoutes({ db, audit, settings, config, clock, getRuntime, version, requireAuth, requireRole }) {
  const router = Router();
  const admin = [requireAuth, requireRole('admin')];
  const q = {
    pageCount: db.prepare('PRAGMA page_count'),
    pageSize: db.prepare('PRAGMA page_size'),
    raw24h: db.prepare('SELECT COUNT(*) AS c FROM readings_raw WHERE ts > ?'),
    m1: db.prepare('SELECT COUNT(*) AS c FROM readings_1m'),
    gateways: db.prepare('SELECT id, topic, name, online, last_seen FROM gateways ORDER BY id'),
  };

  router.get('/system/status', ...admin, (req, res) => {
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
      gateways: q.gateways.all(),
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

  router.get('/audit', ...admin, validate({ query: auditQuery }), (req, res) => {
    const { limit, before } = req.valid.query;
    res.json({ entries: audit.list({ limit: limit ?? 100, before }) });
  });

  return router;
}
