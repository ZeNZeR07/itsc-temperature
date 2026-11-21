// Which Telegram group gets the alerts of a rule (g7-telegram-wording part 2).
//   main  = กลุ่มหลัก (เจ้าหน้าที่) — the existing setting telegram_chat_id
//   admin = กลุ่มผู้ดูแลระบบ — setting telegram_admin_chat_id
// Each rule keeps its choice inside alert_rules.params.notify_to (no schema change); a rule without one uses DEFAULT_NOTIFY_TO.
export const NOTIFY_TO = ['main', 'admin', 'both', 'none'];

export const DEFAULT_NOTIFY_TO = {
  temp_out_of_range: 'main',
  ac_zone_hotter: 'main',
  ac_baseline_dev: 'main',
  ac_slow_cooldown: 'main',
  gateway_offline: 'admin',
  sensor_offline: 'admin',
  low_battery: 'admin',
};

export const defaultNotifyTo = (ruleKey) => DEFAULT_NOTIFY_TO[ruleKey] ?? 'main';

// The stored choice of a rule (params object), or its default when missing / unknown.
export const notifyToOf = (params, ruleKey) => (NOTIFY_TO.includes(params?.notify_to) ? params.notify_to : defaultNotifyTo(ruleKey));

const clean = (v) => (v === null || v === undefined || v === '' ? null : String(v));

// { main, admin } chat ids from the settings (null = not set)
export function chatsOf(settings) {
  return { main: clean(settings.get('telegram_chat_id')), admin: clean(settings.get('telegram_admin_chat_id')) };
}

// The chat a destination really posts to: an admin message goes to the main group while the admin group is not set (never lost).
export const chatFor = (dest, chats) => (dest === 'admin' ? chats.admin ?? chats.main : chats.main);

// The destinations to queue for a rule's choice. Admin-only falls back to the main group; "both" with no admin group is just main
// (one message, not two).
export function destinationsFor(notifyTo, chats) {
  switch (notifyTo) {
    case 'none': return [];
    case 'admin': return [chats.admin ? 'admin' : 'main'];
    case 'both': return chats.admin ? ['main', 'admin'] : ['main'];
    default: return ['main'];
  }
}

// Why a message of this choice cannot be sent now: 'rule_none' (the rule says "ไม่ส่ง Telegram"), 'no_token' (no bot token),
// 'no_chat' (no group it resolves to), or null when it can be sent. Exactly one reason, so the page can say the true one.
export function sendBlocker(notifyTo, chats, tokenSet) {
  if (notifyTo === 'none') return 'rule_none';
  if (!tokenSet) return 'no_token';
  return destinationsFor(notifyTo, chats).some((d) => chatFor(d, chats)) ? null : 'no_chat';
}

// Can a message of this choice really be sent now (bot token + a chat it resolves to)?
export const canSend = (notifyTo, chats, tokenSet) => sendBlocker(notifyTo, chats, tokenSet) === null;
