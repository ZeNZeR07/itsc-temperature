import { createNotificationQueue } from './queue.js';
import { createTelegramSender } from './telegram.js';
import { createNotifyThrottle } from './throttle.js';
import { formatIncidentMessage, formatFlapSummary, isOfflineRule } from './format.js';

const MIN = 60000;

// Turns incident.notify events into queued Telegram messages and runs the sender.
// Offline incidents (gateway / sensor) are rate limited per target: see throttle.js and the rule's notify_window_min.
export function createNotifier({ db, bus, clock, settings, config, logger, incidents, fetch }) {
  const queue = createNotificationQueue({ db, clock });
  const sender = createTelegramSender({ queue, settings, config, clock, fetch, logger });
  const ruleParams = db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?');
  const baseUrl = config.publicBaseUrl;
  let unsub = null;

  const windowMs = (type) => {
    const row = ruleParams.get(type);
    return row ? Number(JSON.parse(row.params).notify_window_min ?? 0) * MIN : 0;
  };

  const throttle = createNotifyThrottle({
    clock,
    send: (incidentId, text) => queue.enqueue(incidentId, text),
    summarize(held, wMs, drops) {
      const last = held.at(-1);
      const incident = incidents.get(last.incidentId);
      return formatFlapSummary(incident, incident.target, {
        count: Math.max(drops, 1), windowMin: Math.round(wMs / MIN), online: last.kind === 'recovered',
      }, { baseUrl });
    },
  });

  return {
    queue,
    sender,
    start() {
      unsub = bus.on('incident.notify', ({ incidentId, kind, note }) => {
        const incident = incidents.get(incidentId);
        if (!incident) return;
        const text = formatIncidentMessage(incident, incident.target, kind, {
          baseUrl, timezone: config.timezone, now: clock.now(), note,
        });
        // reminders keep their own rule settings (repeat_max / repeat_interval_min) and are never merged; a human pressing
        // แจ้งช่าง is never held back by the flap throttle either
        if (isOfflineRule(incident.type) && kind !== 'reminder' && kind !== 'technician_requested') {
          throttle.submit(`${incident.type}:${incident.target_kind}:${incident.target_id}`, { kind, text, incidentId }, windowMs(incident.type));
        } else {
          queue.enqueue(incidentId, text);
        }
      });
      sender.start();
    },
    stop() {
      unsub?.();
      throttle.stop();
      sender.stop();
    },
  };
}
