import { createNotificationQueue } from './queue.js';
import { createTelegramSender } from './telegram.js';
import { formatIncidentMessage } from './format.js';

// Turns incident.notify events into queued Telegram messages and runs the sender.
export function createNotifier({ db, bus, clock, settings, config, logger, incidents, fetch }) {
  const queue = createNotificationQueue({ db, clock });
  const sender = createTelegramSender({ queue, settings, config, clock, fetch, logger });
  let unsub = null;

  return {
    queue,
    sender,
    start() {
      unsub = bus.on('incident.notify', ({ incidentId, kind }) => {
        const incident = incidents.get(incidentId);
        if (!incident) return;
        const text = formatIncidentMessage(incident, incident.target, kind, {
          baseUrl: config.publicBaseUrl, timezone: config.timezone, now: clock.now(),
        });
        queue.enqueue(incidentId, text);
      });
      sender.start();
    },
    stop() {
      unsub?.();
      sender.stop();
    },
  };
}
