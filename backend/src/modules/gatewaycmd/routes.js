import os from 'node:os';
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { TELE_PERIOD, validateWifiValue, validateMqttHost } from '../../../../shared/tasmota.js';
import { listServerAddresses } from './addresses.js';

const id = z.coerce.number().int().positive();
const idParams = z.object({ id });
const emptyBody = z.preprocess((v) => v ?? {}, z.strictObject({}));

const wifiField = (kind) => z.string().superRefine((v, ctx) => {
  const code = validateWifiValue(kind, v);
  if (code) ctx.addIssue({ code: z.ZodIssueCode.custom, message: code });
});
const teleBody = z.strictObject({ seconds: z.number().int().min(TELE_PERIOD.min).max(TELE_PERIOD.max) });
// keepOld: { password } keeps the current network as SSID2 (the fallback); null = the admin chose "no way back" (must be explicit)
const wifiBody = z.strictObject({
  ssid: wifiField('ssid'),
  password: wifiField('password'),
  keepOld: z.strictObject({ password: wifiField('password') }).nullable(),
});

// '' = forget the remembered broker; anything else must be an address a board can reach (not .local, not localhost / 127.x / ::1)
const hostField = z.string().trim().max(253).superRefine((v, ctx) => {
  const code = v === '' ? null : validateMqttHost(v);
  if (code) ctx.addIssue({ code: z.ZodIssueCode.custom, message: code });
});
const defaultsBody = z.strictObject({
  wifiSsid: z.string().max(32).refine((v) => validateWifiValue('ssid', v || 'x') === null, 'invalid_ssid').optional(),
  wifiSsid2: z.string().max(32).refine((v) => validateWifiValue('ssid', v || 'x') === null, 'invalid_ssid').optional(),
  mqttHost: hostField.optional(),
  mqttPort: z.number().int().min(2).max(32766).optional(),
}).refine((b) => Object.keys(b).length > 0, 'at least one field is required');
const sinceQuery = z.object({ since: z.coerce.number().int().min(0) });

const DEFAULTS = { wifiSsid: '', wifiSsid2: '', mqttHost: '', mqttPort: 1883 };
const SETTING_KEYS = { wifiSsid: 'gateway_wifi_ssid', wifiSsid2: 'gateway_wifi_ssid2', mqttHost: 'gateway_mqtt_host', mqttPort: 'gateway_mqtt_port' };

const STATUS = {
  unavailable: 503, rate_limited: 429, no_reply: 504, rejected: 502,
  not_found: 404, no_password: 409, current_ssid_unknown: 409, firmware_missing: 409, ota_url_too_long: 409,
};
const BAD_INPUT = new Set([
  'tele_period_invalid', 'value_forbidden_char', 'ssid_required', 'ssid_too_long', 'password_too_short', 'password_too_long',
  'mqtt_password_short', 'keep_old_required',
]);

// Remote gateway settings over MQTT + the helpers of the web install page. Admin only. Every action that changes a gateway is
// audited (also when it failed), and the audit detail never contains a password.
export function createGatewayAdminRoutes({ devices, settings, audit, firmware, config, getCmd, clock, requireAuth, requireRole, networkInterfaces = os.networkInterfaces }) {
  const router = Router();
  const admin = [requireAuth, requireRole('admin')];
  const log = (req, action, detail) => audit.write({ userId: req.user.id, ip: req.ip ?? null, action, detail });
  const otaUrl = () => `${config.firmwarePublicUrl ?? config.publicBaseUrl}/api/firmware/${firmware.file('ota').name}`;
  const gatewayOr404 = (req, res) => {
    const gw = devices.getGateway(req.valid.params.id);
    if (!gw) res.status(404).json({ error: 'not_found' });
    return gw;
  };
  const cmd = () => getCmd();

  // Runs a remote action: maps known failures to HTTP codes, audits `action` with ok / error.
  async function act(req, res, gw, action, detail, fn, okStatus = 200) {
    try {
      const svc = cmd();
      if (!svc?.available?.()) throw new Error('unavailable');
      const result = await fn(svc);
      if (action) log(req, action, { id: gw.id, topic: gw.topic, ...detail, ok: true });
      res.status(okStatus).json(result);
    } catch (err) {
      const code = err.message;
      const status = STATUS[code] ?? (BAD_INPUT.has(code) ? 400 : null);
      if (!status) throw err;
      if (action) log(req, action, { id: gw.id, topic: gw.topic, ...detail, ok: false, error: code });
      res.status(status).json({ error: code });
    }
  }

  function defaults() {
    const out = {};
    for (const [k, key] of Object.entries(SETTING_KEYS)) out[k] = settings.get(key) ?? DEFAULTS[k];
    // older versions pre-filled (and remembered) "localhost": a board can never use it, so do not offer it again
    if (validateMqttHost(out.mqttHost) === 'mqtt_host_loopback') out.mqttHost = '';
    return out;
  }

  // ---- install page helpers --------------------------------------------------------------------------------------------------------
  router.get('/gateways/install/info', ...admin, (req, res) => {
    res.json({ firmware: firmware.status(), defaults: defaults() });
  });
  router.put('/gateways/install/defaults', ...admin, validate({ body: defaultsBody }), (req, res) => {
    const b = req.valid.body;
    const next = {};
    for (const [k, v] of Object.entries(b)) next[SETTING_KEYS[k]] = v;
    settings.setMany(next);
    log(req, 'settings.gateway_install', b); // WiFi names and the broker host only, never a password
    res.json({ defaults: defaults() });
  });
  // The addresses a board could use to reach this server (shown as suggestions next to the broker field).
  router.get('/gateways/install/addresses', ...admin, (req, res) => {
    res.json({ addresses: listServerAddresses(networkInterfaces()) });
  });
  // esp-web-tools reads this to know what to write: the full factory image at offset 0 (a blank board).
  router.get('/gateways/install/manifest', ...admin, (req, res) => {
    const st = firmware.status();
    if (!st.factoryReady) return res.status(503).json({ error: 'firmware_missing' });
    res.json({
      name: 'Tasmota32 Bluetooth',
      version: st.version,
      new_install_prompt_erase: true,
      new_install_improv_wait_time: 0, // Tasmota does not speak Improv: do not wait for it after flashing
      builds: [{ chipFamily: 'ESP32', parts: [{ path: `/api/firmware/${firmware.file('factory').name}`, offset: 0 }] }],
    });
  });
  // The install page polls this after the settings were sent: has the gateway connected (LWT Online) and sent sensor data since `since`?
  router.get('/gateways/:id/install-status', ...admin, validate({ params: idParams, query: sinceQuery }), (req, res) => {
    const gw = gatewayOr404(req, res);
    if (!gw) return;
    const { since } = req.valid.query;
    res.json({
      online: Boolean(gw.online) && gw.last_seen != null && gw.last_seen >= since,
      lastSeen: gw.last_seen,
      sensors: devices.listSensorsHeardBy(gw.id, since),
      now: clock.now(),
    });
  });

  // ---- remote settings -------------------------------------------------------------------------------------------------------------
  router.get('/gateways/:id/remote', ...admin, validate({ params: idParams }), (req, res) => {
    const gw = gatewayOr404(req, res);
    if (!gw) return;
    res.json({
      available: Boolean(cmd()?.available?.()),
      status: cmd()?.lastStatus?.(gw.topic) ?? null,
      mqttPendingAt: devices.getGatewayMqttPendingAt(gw.id),
      firmware: firmware.status(),
      otaUrl: otaUrl(),
    });
  });

  router.post('/gateways/:id/remote/refresh', ...admin, validate({ params: idParams, body: emptyBody }), async (req, res) => {
    const gw = gatewayOr404(req, res);
    if (!gw) return;
    await act(req, res, gw, null, {}, async (svc) => ({ status: await svc.refreshStatus(gw.topic) }));
  });

  router.post('/gateways/:id/remote/tele-period', ...admin, validate({ params: idParams, body: teleBody }), async (req, res) => {
    const gw = gatewayOr404(req, res);
    if (!gw) return;
    const { seconds } = req.valid.body;
    await act(req, res, gw, 'devices.gateway.remote.tele_period', { seconds }, (svc) => svc.setTelePeriod(gw.topic, seconds));
  });

  router.post('/gateways/:id/remote/restart', ...admin, validate({ params: idParams, body: emptyBody }), async (req, res) => {
    const gw = gatewayOr404(req, res);
    if (!gw) return;
    await act(req, res, gw, 'devices.gateway.remote.restart', {}, async (svc) => { await svc.restart(gw.topic); return { ok: true }; });
  });

  router.post('/gateways/:id/remote/upgrade', ...admin, validate({ params: idParams, body: emptyBody }), async (req, res) => {
    const gw = gatewayOr404(req, res);
    if (!gw) return;
    await act(req, res, gw, 'devices.gateway.remote.upgrade', { version: firmware.version }, async (svc) => {
      if (!firmware.status().otaReady) throw new Error('firmware_missing');
      await svc.upgrade(gw.topic, { url: otaUrl() });
      return { ok: true, version: firmware.version };
    });
  });

  router.post('/gateways/:id/remote/wifi', ...admin, validate({ params: idParams, body: wifiBody }), async (req, res) => {
    const gw = gatewayOr404(req, res);
    if (!gw) return;
    const { ssid, password, keepOld } = req.valid.body;
    // passwords go to the gateway only: not stored, not logged, not in the audit detail
    await act(req, res, gw, 'devices.gateway.remote.wifi', { ssid, keptOld: Boolean(keepOld) }, async (svc) => {
      const r = await svc.changeWifi(gw.topic, { ssid, password, keepOld });
      return r;
    });
  });

  router.post('/gateways/:id/remote/mqtt-password', ...admin, validate({ params: idParams, body: emptyBody }), async (req, res) => {
    const gw = gatewayOr404(req, res);
    if (!gw) return;
    await act(req, res, gw, 'devices.gateway.remote.mqtt_password', {}, (svc) => svc.changeMqttPassword(gw.id), 202);
  });
  router.delete('/gateways/:id/remote/mqtt-password', ...admin, validate({ params: idParams }), (req, res) => {
    const gw = gatewayOr404(req, res);
    if (!gw) return;
    const cancelled = cmd()?.cancelMqttPasswordChange?.(gw.id) ?? devices.clearGatewayMqttPending(gw.id);
    log(req, 'devices.gateway.remote.mqtt_password_cancel', { id: gw.id, topic: gw.topic, cancelled });
    res.json({ cancelled });
  });

  return router;
}

// Public (a gateway downloads its update without a login): only the two pinned files, only when their checksum matches.
export function createFirmwareRoutes({ firmware }) {
  const router = Router();
  router.get('/firmware/:name', (req, res) => {
    const file = firmware.resolve(req.params.name);
    if (!file) return res.status(404).json({ error: 'not_found' });
    // dotfiles: 'allow' — the data dir may live under a dot-folder (preview: .pv/data); the name is one of two pinned names.
    res.type('application/octet-stream').sendFile(file, { maxAge: '1h', dotfiles: 'allow' }, (err) => {
      if (err && !res.headersSent) res.status(err.status === 404 ? 404 : 500).json({ error: err.status === 404 ? 'not_found' : 'internal_error' });
    });
  });
  return router;
}
