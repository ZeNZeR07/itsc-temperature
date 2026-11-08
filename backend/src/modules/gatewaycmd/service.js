import { buildWifiChange, buildMqttCredentialChange, parseStatus, validateTelePeriod } from '../../../../shared/tasmota.js';
import { generateMqttPassword } from '../gatewayauth/password.js';

const OTA_URL_MAX = 100; // Tasmota: "OtaUrl: set address for OTA (100 char limit)"

// Remote gateway settings: publishes Tasmota commands to cmnd/<topic>/<Command> and reads the answer on stat/<topic>/<RESULT|STATUS0>
// (the ingest service turns every stat/+/+ message into a `gateway.stat` bus event). Errors are Error(code) with these codes:
//   unavailable (no MQTT) · rate_limited · no_reply (timeout) · rejected (the gateway answered with another value) · and the
//   validation codes of shared/tasmota.js. One command at a time per gateway, so a reply is never matched to the wrong command.
export function createGatewayCommands({
  bus, publish, devices, clock, timeoutMs = 6000, rate = { max: 12, windowMs: 60_000 }, onMqttPasswordApplied = () => {},
}) {
  const waiters = new Map(); // topic -> { expect (stat suffix), key (lower-case command name, RESULT only), resolve }
  const queues = new Map(); // topic -> tail of the promise chain
  const sent = new Map(); // topic -> timestamps of recent commands (rate limit)
  const statuses = new Map(); // topic -> last parsed Status 0 (+ at)
  let unsubscribe = [];

  function onStat({ topic, suffix, text }) {
    const w = waiters.get(topic);
    if (!w || w.expect !== suffix) return;
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    // A RESULT is matched by its JSON key (= the command name): a Backlog makes Tasmota answer once per command, and a late answer of the
    // previous command must never complete the next one. "Command" is Tasmota's "Unknown" answer to a command it does not know.
    if (w.key) {
      const keys = parsed && typeof parsed === 'object' ? Object.keys(parsed).map((k) => k.toLowerCase()) : [];
      if (!keys.includes(w.key) && !keys.includes('command')) return;
    }
    waiters.delete(topic);
    w.resolve(parsed);
  }

  // The state of an MQTT password change is in the database. It is confirmed in two ways: the broker saw the gateway log in with the new
  // password (dbAuth promotes it; we only audit it here), or - Mosquitto, whose file holds only the new password after export-mqtt - the
  // gateway is Online after the export.
  function onGatewayStatus({ gatewayId, topic, online }) {
    if (!online) return;
    const exported = devices.promoteExportedMqttPending(gatewayId);
    const byBroker = devices.takeMqttPromoted(gatewayId); // also clears the mark set by the line above
    if (exported || byBroker) onMqttPasswordApplied({ id: gatewayId, topic });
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

  // RESULT answers carry the command name as key; for a Backlog the last command answers last.
  function resultKey(command, payload) {
    let name = command;
    if (/^backlog$/i.test(command)) name = String(payload).split(';').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean).at(-1) ?? command;
    return name.toLowerCase();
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
      waiters.set(topic, { expect, key: expect === 'RESULT' ? resultKey(command, payload) : null, resolve: done });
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
    forget(topic) { statuses.delete(topic); },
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

    // The new password is stored next to the current one. The dev broker accepts both until the gateway logs in with the new one (then it
    // becomes the only one, at login time); Mosquitto's file holds only the new one after export-mqtt. A no_reply does not undo anything:
    // the gateway may have applied it, so the pending password stays until it logs in or the admin cancels.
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
      return { state: 'pending', pendingAt };
    },

    // false when nothing is pending any more - e.g. the gateway already logged in with the new password, which is then the only one.
    cancelMqttPasswordChange(gatewayId) {
      return devices.clearGatewayMqttPending(gatewayId);
    },
  };
}
