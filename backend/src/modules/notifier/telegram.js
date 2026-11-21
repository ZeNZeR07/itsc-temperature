import { isLocalBaseUrl, LOCAL_LINK_WARNING } from './baseUrl.js';

const MIN_GAP_MS = 1000;
const WINDOW_MS = 60000;
const MAX_PER_WINDOW = 20;
const MAX_BACKOFF_MS = 10 * 60000;

export function createTelegramSender({ queue, settings, config, clock, fetch = globalThis.fetch, logger }) {
  let timer = null;
  let busy = false;
  let lastSendAt = -Infinity;
  let pausedUntil = 0;
  let sentTimes = [];
  let lastSentAt = null; // last time Telegram accepted a message
  let lastError = null; // { at, reason } of the last failed attempt; cleared by the next success
  const ok = () => { lastSentAt = clock.now(); lastError = null; };
  const fail = (reason) => { lastError = { at: clock.now(), reason: String(reason).slice(0, 120) }; };

  const credentials = () => {
    const chatId = settings.get('telegram_chat_id');
    return config.telegramBotToken && chatId ? { token: config.telegramBotToken, chatId: String(chatId) } : null;
  };

  async function post(text, { token, chatId }) {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    });
    let body = null;
    try { body = await res.json(); } catch { /* non-JSON error body */ }
    return { status: res.status, ok: res.ok, body };
  }

  async function tick() {
    if (busy) return;
    const now = clock.now();
    if (now < pausedUntil || now - lastSendAt < MIN_GAP_MS) return;
    sentTimes = sentTimes.filter((t) => now - t < WINDOW_MS);
    if (sentTimes.length >= MAX_PER_WINDOW) return;
    const creds = credentials();
    if (!creds) return;
    const row = queue.nextDue();
    if (!row) return;

    busy = true;
    lastSendAt = now;
    sentTimes.push(now);
    try {
      const r = await post(row.text, creds);
      if (r.ok) {
        queue.markSent(row.id);
        ok();
      } else if (r.status === 429) {
        fail('rate_limited');
        const wait = Math.max(1, Number(r.body?.parameters?.retry_after) || 1) * 1000;
        pausedUntil = clock.now() + wait;
        queue.markFailed(row.id, wait);
        logger.warn({ retryAfterMs: wait }, 'telegram rate limited');
      } else if (r.status >= 500) {
        fail(`http_${r.status}`);
        queue.markFailed(row.id, Math.min(2 ** row.attempts * 5000, MAX_BACKOFF_MS));
        logger.warn({ status: r.status }, 'telegram server error, will retry');
      } else {
        fail(r.body?.description ?? `http_${r.status}`);
        logger.error({ status: r.status, description: r.body?.description }, 'telegram rejected message, dropping it');
        queue.markSent(row.id);
      }
    } catch (err) {
      fail('network_error');
      queue.markFailed(row.id, Math.min(2 ** row.attempts * 5000, MAX_BACKOFF_MS));
      logger.warn({ err: err.name }, 'telegram request failed, will retry');
    } finally {
      busy = false;
    }
  }

  return {
    tick,
    status: () => ({
      lastSentAt: Math.max(lastSentAt ?? 0, queue.lastSentAt?.() ?? 0) || null, // memory + the queue table (survives a restart)
      lastError: lastError ? { ...lastError } : null,
    }),
    start() {
      if (timer === null) timer = clock.setInterval(tick, 1000);
    },
    stop() {
      if (timer !== null) clock.clearInterval(timer);
      timer = null;
    },
    async sendTest() {
      const creds = credentials();
      if (!creds) return { ok: false, error: config.telegramBotToken ? 'chat_id_missing' : 'token_missing' };
      try {
        // links to localhost cannot be opened from a phone: say so in the test message itself
        const warn = isLocalBaseUrl(config.publicBaseUrl) ? `\n${LOCAL_LINK_WARNING}` : '';
        const r = await post(`✅ ทดสอบการแจ้งเตือน ITSC Temperature Monitoring${warn}`, creds);
        if (r.ok) ok(); else fail(r.body?.description ?? `http_${r.status}`);
        return r.ok ? { ok: true } : { ok: false, error: r.body?.description ?? `http_${r.status}` };
      } catch {
        fail('network_error');
        return { ok: false, error: 'network_error' };
      }
    },
  };
}
