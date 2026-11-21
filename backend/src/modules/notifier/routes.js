import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { isLocalBaseUrl, effectiveBaseUrl } from './baseUrl.js';
import { SUMMARY_DEFAULTS } from './dailySummary.js';

// Telegram chat ids are numeric (groups are negative) or @channelname; null/empty clears it.
const chatId = z.union([z.string().trim().regex(/^(-?\d{1,20}|@[A-Za-z0-9_]{5,64})$/), z.literal(''), z.null()]);

// The address the links in the messages start with: http(s)://host[:port], no path / query / user. null / '' = back to PUBLIC_BASE_URL.
// Saved as the plain origin ("http://192.168.137.1:5173").
export function normalizeLinkBase(v) {
  let u;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname || u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null;
  if (/[\s<>"']/.test(v)) return null;
  return u.origin;
}
const linkBase = z.union([
  z.string().trim().max(200).refine((v) => v === '' || normalizeLinkBase(v) !== null, 'invalid_url'),
  z.null(),
]);

const putBody = z
  .strictObject({
    chatId: chatId.optional(),
    adminChatId: chatId.optional(),
    linkBaseUrl: linkBase.optional(),
    summaryEnabled: z.boolean().optional(),
    summaryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    summaryTo: z.enum(['main', 'admin', 'both']).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'at least one field is required');

const testBody = z.preprocess((v) => v ?? {}, z.strictObject({ target: z.enum(['main', 'admin']).optional() }));

// `getSender` / `getSummary` are late-bound because those only exist once the runtime has started.
export function createNotifierRoutes({ settings, queue, config, audit, getSender, getSummary = () => null, requireAuth, requireRole }) {
  const router = Router();
  router.use(requireAuth, requireRole('admin'));

  const summary = () => ({
    enabled: settings.get('telegram_summary_enabled') ?? SUMMARY_DEFAULTS.enabled,
    time: settings.get('telegram_summary_time') ?? SUMMARY_DEFAULTS.time,
    to: settings.get('telegram_summary_to') ?? SUMMARY_DEFAULTS.to,
    lastDay: settings.get('telegram_summary_last_day') ?? null,
  });

  // Everything the settings page shows. The link address: the one chosen on the page, else PUBLIC_BASE_URL from .env (which the
  // origin check of the API keeps using, untouched).
  const state = () => {
    const effective = effectiveBaseUrl(settings, config);
    return {
      chatId: settings.get('telegram_chat_id') ?? null,
      adminChatId: settings.get('telegram_admin_chat_id') ?? null,
      tokenConfigured: Boolean(config.telegramBotToken),
      pending: queue.pendingCount(),
      publicBaseUrl: config.publicBaseUrl,
      linkBaseUrl: settings.get('link_base_url') ?? null,
      effectiveBaseUrl: effective,
      baseUrlIsLocal: isLocalBaseUrl(effective),
      summary: summary(),
    };
  };

  router.get('/settings', (req, res) => res.json(state()));

  router.put('/settings', validate({ body: putBody }), (req, res) => {
    const b = req.valid.body;
    const detail = {};
    const next = {};
    if ('chatId' in b) { next.telegram_chat_id = b.chatId || null; detail.chatIdSet = next.telegram_chat_id !== null; }
    if ('adminChatId' in b) { next.telegram_admin_chat_id = b.adminChatId || null; detail.adminChatIdSet = next.telegram_admin_chat_id !== null; }
    if ('linkBaseUrl' in b) { next.link_base_url = b.linkBaseUrl ? normalizeLinkBase(b.linkBaseUrl) : null; detail.linkBaseUrl = next.link_base_url ?? 'default'; }
    if ('summaryEnabled' in b) { next.telegram_summary_enabled = b.summaryEnabled; detail.summaryEnabled = b.summaryEnabled; }
    if ('summaryTime' in b) { next.telegram_summary_time = b.summaryTime; detail.summaryTime = b.summaryTime; }
    if ('summaryTo' in b) { next.telegram_summary_to = b.summaryTo; detail.summaryTo = b.summaryTo; }
    settings.setMany(next);
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'notifier.settings_update', detail });
    res.json(state());
  });

  // target: 'main' (default) | 'admin'. The reply carries the link the messages would send.
  router.post('/test', validate({ body: testBody }), async (req, res) => {
    const target = req.valid.body.target ?? 'main';
    const sender = getSender();
    const result = sender ? await sender.sendTest(target) : { ok: false, error: 'notifier_not_running' };
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'notifier.test', detail: { ok: result.ok, target } });
    res.json(result);
  });

  // Today's summary right now, to the summary destination (does not count as the day's scheduled summary).
  router.post('/summary-test', async (req, res) => {
    const svc = getSummary();
    const result = svc ? await svc.sendNow() : { ok: false, error: 'notifier_not_running' };
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'notifier.summary_test', detail: { ok: result.ok } });
    res.json(result);
  });

  return router;
}
