import { createNotificationQueue } from './queue.js';
import { createTelegramSender } from './telegram.js';
import { createNotifyThrottle } from './throttle.js';
import { formatIncidentMessage, formatFlapSummary, isOfflineRule } from './format.js';
import { effectiveBaseUrl } from './baseUrl.js';
import { chatsOf, destinationsFor, notifyToOf } from './routing.js';
import { createDailySummary } from './dailySummary.js';

const MIN = 60000;

// Turns incident.notify events into queued Telegram messages and runs the sender.
// Each rule says where its messages go (alert_rules.params.notify_to: main / admin / both / none, see routing.js).
// Offline incidents (gateway / sensor) are rate limited per target and per group: see throttle.js and the rule's notify_window_min.
export function createNotifier({ db, bus, clock, settings, config, logger, incidents, fetch }) {
  const queue = createNotificationQueue({ db, clock });
  const sender = createTelegramSender({ queue, settings, config, clock, fetch, logger });
  const summary = createDailySummary({ db, clock, settings, config, queue, sender, incidents, logger });
  const ruleParams = db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?');
  // read at every message: the address chosen on the Telegram page takes effect at once, without a restart
  const baseUrl = () => effectiveBaseUrl(settings, config);
  let unsub = null;

  const paramsOf = (type) => {
    const row = ruleParams.get(type);
    return row ? JSON.parse(row.params) : {};
  };
  const windowMs = (type) => Number(paramsOf(type).notify_window_min ?? 0) * MIN;

  const throttle = createNotifyThrottle({
    clock,
    send: (incidentId, text, dest) => queue.enqueue(incidentId, text, dest),
    summarize(held, wMs, drops) {
      const last = held.at(-1);
      const incident = incidents.get(last.incidentId);
      return formatFlapSummary(incident, incident.target, {
        count: Math.max(drops, 1), windowMin: Math.round(wMs / MIN), online: last.kind === 'recovered',
      }, { baseUrl: baseUrl() });
    },
  });

  return {
    queue,
    sender,
    summary,
    start() {
      unsub = bus.on('incident.notify', ({ incidentId, kind, note, by }) => {
        const incident = incidents.get(incidentId);
        if (!incident) return;
        // where this rule's messages go; 'none' = web only (the incident itself is already created)
        const dests = destinationsFor(notifyToOf(paramsOf(incident.type), incident.type), chatsOf(settings));
        if (!dests.length) return;
        const text = formatIncidentMessage(incident, incident.target, kind, {
          baseUrl: baseUrl(), timezone: config.timezone, now: clock.now(), note, by, bounds: { min: settings.get('temp_min'), max: settings.get('temp_max') },
        });
        for (const dest of dests) {
          // reminders keep their own rule settings (repeat_max / repeat_interval_min) and are never merged; a human pressing
          // แจ้งช่าง is never held back by the flap throttle either
          if (isOfflineRule(incident.type) && kind !== 'reminder' && kind !== 'technician_requested') {
            throttle.submit(`${incident.type}:${incident.target_kind}:${incident.target_id}:${dest}`, { kind, text, incidentId, dest }, windowMs(incident.type));
          } else {
            queue.enqueue(incidentId, text, dest);
          }
        }
      });
      sender.start();
      summary.start();
    },
    stop() {
      unsub?.();
      throttle.stop();
      summary.stop();
      sender.stop();
    },
  };
}
