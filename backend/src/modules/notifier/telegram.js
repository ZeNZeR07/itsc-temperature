import { isLocalBaseUrl, LOCAL_LINK_WARNING, effectiveBaseUrl } from './baseUrl.js';
import { chatsOf, chatFor } from './routing.js';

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

  // dest 'main' | 'admin'. A queued admin message goes to the main group while no admin group is set (never lost).
  const credentials = (dest = 'main') => {
    const chatId = chatFor(dest, chatsOf(settings));
    return config.telegramBotToken && chatId ? { token: config.telegramBotToken, chatId } : null;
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
    // a row whose group has no chat id waits; the rows of the other group are not blocked behind it
    const row = queue.nextDue((dest) => credentials(dest) !== null);
    if (!row) return;
    const creds = credentials(row.dest);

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
    // One group, no fallback: a test of the admin group must reach the admin group. Also returns the link the messages would carry.
    async sendTest(target = 'main') {
      const chatId = chatsOf(settings)[target === 'admin' ? 'admin' : 'main'];
      const creds = config.telegramBotToken && chatId ? { token: config.telegramBotToken, chatId } : null;
      const link = effectiveBaseUrl(settings, config);
      if (!creds) return { ok: false, error: config.telegramBotToken ? 'chat_id_missing' : 'token_missing' };
      try {
        // links to localhost cannot be opened from a phone: say so in the test message itself
        const warn = isLocalBaseUrl(link) ? `\n${LOCAL_LINK_WARNING}` : '';
        const group = target === 'admin' ? 'กลุ่มผู้ดูแลระบบ' : 'กลุ่มหลัก';
        const r = await post(`✅ ทดสอบการแจ้งเตือน ITSC Temperature Monitoring (${group})\nลิงก์ในข้อความจะเป็น: ${link.replace(/\/$/, '')}/incidents/…${warn}`, creds);
        if (r.ok) ok(); else fail(r.body?.description ?? `http_${r.status}`);
        return r.ok ? { ok: true, link } : { ok: false, error: r.body?.description ?? `http_${r.status}` };
      } catch {
        fail('network_error');
        return { ok: false, error: 'network_error' };
      }
    },
    // Send a text straight away (the daily-summary test button); dest falls back like a queued message.
    async sendText(text, dest = 'main') {
      const creds = credentials(dest);
      if (!creds) return { ok: false, error: config.telegramBotToken ? 'chat_id_missing' : 'token_missing' };
      try {
        const r = await post(text, creds);
        if (r.ok) ok(); else fail(r.body?.description ?? `http_${r.status}`);
        return r.ok ? { ok: true } : { ok: false, error: r.body?.description ?? `http_${r.status}` };
      } catch {
        fail('network_error');
        return { ok: false, error: 'network_error' };
      }
    },
  };
}
