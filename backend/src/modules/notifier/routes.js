import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { isLocalBaseUrl } from './baseUrl.js';

// Telegram chat ids are numeric (groups are negative) or @channelname; null/empty clears it.
const putBody = z.strictObject({
  chatId: z.union([z.string().trim().regex(/^(-?\d{1,20}|@[A-Za-z0-9_]{5,64})$/), z.literal(''), z.null()]),
});

// `getSender` is late-bound because the sender only exists once the runtime has started.
export function createNotifierRoutes({ settings, queue, config, audit, getSender, requireAuth, requireRole }) {
  const router = Router();
  router.use(requireAuth, requireRole('admin'));

  // What the settings page needs to know about the links in the messages (read-only: it comes from PUBLIC_BASE_URL in .env).
  const linkInfo = () => ({ publicBaseUrl: config.publicBaseUrl, baseUrlIsLocal: isLocalBaseUrl(config.publicBaseUrl) });

  router.get('/settings', (req, res) => {
    res.json({
      chatId: settings.get('telegram_chat_id') ?? null,
      tokenConfigured: Boolean(config.telegramBotToken),
      pending: queue.pendingCount(),
      ...linkInfo(),
    });
  });

  router.put('/settings', validate({ body: putBody }), (req, res) => {
    const chatId = req.valid.body.chatId || null;
    settings.set('telegram_chat_id', chatId);
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'notifier.settings_update', detail: { chatIdSet: chatId !== null } });
    res.json({ chatId, tokenConfigured: Boolean(config.telegramBotToken), pending: queue.pendingCount(), ...linkInfo() });
  });

  router.post('/test', async (req, res) => {
    const sender = getSender();
    const result = sender ? await sender.sendTest() : { ok: false, error: 'notifier_not_running' };
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'notifier.test', detail: { ok: result.ok } });
    res.json(result);
  });

  return router;
}
