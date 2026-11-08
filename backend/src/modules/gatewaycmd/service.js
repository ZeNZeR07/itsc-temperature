import { buildWifiChange, buildMqttCredentialChange, parseStatus, validateTelePeriod } from '../../../../shared/tasmota.js';
import { generateMqttPassword } from '../gatewayauth/password.js';

const OTA_URL_MAX = 100; // Tasmota: "OtaUrl: set address for OTA (100 char limit)"
// The MQTT password change is only confirmed by a reconnect that happens after the gateway acknowledged the command.
const PENDING_CONFIRM_MS = 15 * 60_000;

// Remote gateway settings: publishes Tasmota commands to cmnd/<topic>/<Command> and reads the answer on stat/<topic>/<RESULT|STATUS0>
// (the ingest service turns every stat/+/+ message into a `gateway.stat` bus event). Errors are Error(code) with these codes:
//   unavailable (no MQTT) · rate_limited · no_reply (timeout) · rejected (the gateway answered with another value) · and the
//   validation codes of shared/tasmota.js. One command at a time per gateway, so a reply is never matched to the wrong command.
export function createGatewayCommands({
  bus, publish, devices, clock, timeoutMs = 6000, rate = { max: 12, windowMs: 60_000 }, onMqttPasswordApplied = () => {},
}) {
  const waiters = new Map(); // topic -> { expect, resolve }
  const queues = new Map(); // topic -> tail of the promise chain
  const sent = new Map(); // topic -> timestamps of recent commands (rate limit)
  const statuses = new Map(); // topic -> last parsed Status 0 (+ at)
  const awaitingReconnect = new Map(); // topic -> { gatewayId, ackAt }
  let unsubscribe = [];

  function onStat({ topic, suffix, text }) {
    const w = waiters.get(topic);
    if (!w || w.expect !== suffix) return;
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    waiters.delete(topic);
    w.resolve(parsed);
  }

  function onGatewayStatus({ gatewayId, topic, online }) {
    if (!online) return;
    const w = awaitingReconnect.get(topic);
    if (!w || clock.now() - w.ackAt > PENDING_CONFIRM_MS) return;
    awaitingReconnect.delete(topic);
    if (devices.promoteGatewayMqttPending(gatewayId)) onMqttPasswordApplied({ id: gatewayId, topic });
  }

  function checkRate(topic) {
    const now = clock.now();
    const recent = (sent.get(topic) ?? []).filter((t) => now - t < rate.windowMs);
    if (recent.length >= rate.max) {
      sent.set(topic, recent);
      throw new Error('rate_limited');
    }
    recent.push(now);
    sent.set(topic, recent);
  }

  function exchange(topic, command, payload, expect) {
    if (!publish) throw new Error('unavailable');
    checkRate(topic);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (waiters.get(topic)?.resolve === done) waiters.delete(topic);
        reject(new Error('no_reply'));
      }, timeoutMs);
      const done = (parsed) => { clearTimeout(timer); resolve(parsed); };
      waiters.set(topic, { expect, resolve: done });
      Promise.resolve(publish(`cmnd/${topic}/${command}`, payload)).catch(() => {
        clearTimeout(timer);
        waiters.delete(topic);
        reject(new Error('unavailable'));
      });
    });
  }

  // Serialised per gateway.
  function send(topic, command, payload = '', { expect = 'RESULT' } = {}) {
    if (!publish) return Promise.reject(new Error('unavailable'));
    const run = (queues.get(topic) ?? Promise.resolve()).then(() => exchange(topic, command, payload, expect));
    queues.set(topic, run.catch(() => {}));
    return run;
  }

  async function refreshStatus(topic) {
    const reply = await send(topic, 'Status', '0', { expect: 'STATUS0' });
    const parsed = parseStatus(reply);
    if (!parsed) throw new Error('rejected');
    const status = { ...parsed, at: clock.now() };
    statuses.set(topic, status);
    return status;
  }

  async function sendBacklog(topic, payloads) {
    let reply = null;
    for (const p of Array.isArray(payloads) ? payloads : [payloads]) reply = await send(topic, 'Backlog', p);
    return reply;
  }

  return {
    start() {
      unsubscribe = [bus.on('gateway.stat', onStat), bus.on('gateway.status', onGatewayStatus)];
    },
    stop() {
      for (const off of unsubscribe) off();
      unsubscribe = [];
      waiters.clear();
    },
    available: () => Boolean(publish),
    lastStatus: (topic) => statuses.get(topic) ?? null,
    forget(topic) { statuses.delete(topic); awaitingReconnect.delete(topic); },
    send,
    refreshStatus,

    async setTelePeriod(topic, seconds) {
      if (!validateTelePeriod(seconds)) throw new Error('tele_period_invalid');
      const reply = await send(topic, 'TelePeriod', String(seconds));
      if (reply?.TelePeriod !== seconds) throw new Error('rejected');
      const cached = statuses.get(topic);
      if (cached) statuses.set(topic, { ...cached, telePeriod: seconds });
      return { telePeriod: seconds };
    },

    async restart(topic) {
      const reply = await send(topic, 'Restart', '1');
      statuses.delete(topic);
      return reply ?? {};
    },

    // OTA to the pinned build hosted by this server.
    async upgrade(topic, { url }) {
      if (typeof url !== 'string' || !/^https?:\/\//.test(url)) throw new Error('ota_url_invalid');
      if (url.length > OTA_URL_MAX) throw new Error('ota_url_too_long');
      await send(topic, 'OtaUrl', url);
      await send(topic, 'Upgrade', '1');
      statuses.delete(topic);
      return { url };
    },

    // keepOld = { password } keeps the CURRENT network as SSID2 (the password cannot be read back from Tasmota, so the admin gives it);
    // keepOld = null means no way back (the page warns). The WiFi password is passed to the gateway and never stored or logged.
    async changeWifi(topic, { ssid, password, keepOld }) {
      if (keepOld === undefined) throw new Error('keep_old_required');
      let previousSsid = null;
      let old = null;
      if (keepOld) {
        previousSsid = (await refreshStatus(topic)).ssid;
        if (!previousSsid) throw new Error('current_ssid_unknown');
        old = { ssid: previousSsid, password: keepOld.password };
      }
      const payloads = buildWifiChange({ ssid, password, keepOld: old }); // validates before anything is sent
      await sendBacklog(topic, payloads);
      statuses.delete(topic);
      return { previousSsid, keptOld: Boolean(old) };
    },

    // Both the current and the new password are accepted by the broker until the gateway reconnects after acknowledging the new one;
    // only then does the new one replace the old (devices.promoteGatewayMqttPending). If it never reconnects the old one still works.
    async changeMqttPassword(gatewayId) {
      const gateway = devices.getGateway(gatewayId);
      if (!gateway) throw new Error('not_found');
      const password = generateMqttPassword();
      const { pendingAt } = devices.setGatewayMqttPending(gatewayId, password); // throws no_password
      try {
        await sendBacklog(gateway.topic, buildMqttCredentialChange({ password }));
      } catch (err) {
        // nothing was sent (limit, no broker connection): do not leave a password around that no gateway has
        if (err.message !== 'no_reply') devices.clearGatewayMqttPending(gatewayId);
        throw err;
      }
      awaitingReconnect.set(gateway.topic, { gatewayId, ackAt: clock.now() });
      return { state: 'pending', pendingAt };
    },

    cancelMqttPasswordChange(gatewayId) {
      const gateway = devices.getGateway(gatewayId);
      if (gateway) awaitingReconnect.delete(gateway.topic);
      return devices.clearGatewayMqttPending(gatewayId);
    },
  };
}
