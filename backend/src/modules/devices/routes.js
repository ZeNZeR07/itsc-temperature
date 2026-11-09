import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { AC_KINDS } from './acKind.js';
import { normalizeMac } from './mac.js';
import { generateMqttPassword } from '../gatewayauth/password.js';

const id = z.coerce.number().int().positive();
const idParams = z.object({ id });
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const size = z.number().positive().max(1000);
const coord = z.number().min(0).max(1000);

const sensorPatch = z.strictObject({
  name: z.string().trim().min(1).max(64).optional(),
  roomId: id.nullable().optional(),
  x_m: coord.nullable().optional(),
  y_m: coord.nullable().optional(),
  state: z.enum(['unassigned', 'active', 'disabled']).optional(),
  // "ล้างประวัติเดิมของเซนเซอร์นี้": only while a discovered sensor is being added
  wipeHistory: z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, 'at least one field is required');

const macField = z.string().max(32).transform((v, ctx) => {
  const mac = normalizeMac(v);
  if (!mac) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'invalid_mac' });
  return mac ?? z.NEVER;
});

const sensorCreate = z.strictObject({
  name: z.string().trim().min(1).max(64),
  mac: macField,
  roomId: id.nullable().optional(),
  wipeHistory: z.boolean().optional(),
});

// which sensor's history the add form asks about: by MAC (typed / from the discovered list) or by id
const historyQuery = z.object({ mac: macField.optional(), id: id.optional() })
  .refine((q) => (q.mac === undefined) !== (q.id === undefined), 'mac or id');

// Per-weekday opening hours (ISO weekday 1=Mon..7=Sun). A weekday that is not listed is closed.
// Same-day windows only: open_time must be before close_time.
const hoursList = z.array(z.strictObject({
  weekday: z.number().int().min(1).max(7),
  open_time: hhmm,
  close_time: hhmm,
}).refine((h) => h.open_time < h.close_time, { message: 'close_time must be after open_time', path: ['close_time'] }))
  .max(7)
  .refine((a) => new Set(a.map((h) => h.weekday)).size === a.length, 'weekdays must be unique');
const hoursBody = z.strictObject({ hours: hoursList });

const sensorQuery = z.object({
  roomId: id.optional(),
  state: z.enum(['unassigned', 'active', 'disabled']).optional(),
});

const gatewayPatch = z.strictObject({ name: z.string().trim().min(1).max(64) });
// topic = the Tasmota `Topic` of the ESP32 = its MQTT username
const gatewayCreate = z.strictObject({ topic: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), name: z.string().trim().min(1).max(64).optional() });
const emptyBody = z.preprocess((v) => v ?? {}, z.strictObject({}));

const roomFields = {
  name: z.string().trim().min(1).max(100),
  site: z.string().trim().max(100).nullable(),
  width_m: size,
  depth_m: size,
  height_m: size,
};
const roomCreate = z.strictObject({ ...roomFields, site: roomFields.site.optional(), hours: hoursList.optional() });
const sceneFields = {
  builtin_scene: z.literal('co_working').nullable().optional(),
  model3d_scale: z.number().positive().max(1000).optional(),
  model3d_rotation_y: z.number().min(-360).max(360).optional(),
  model3d_offset_x: z.number().min(-1000).max(1000).optional(),
  model3d_offset_z: z.number().min(-1000).max(1000).optional(),
  model3d_offset_y: z.number().min(-1000).max(1000).optional(),
};
const roomPatch = z.strictObject({
  ...Object.fromEntries(Object.entries(roomFields).map(([k, v]) => [k, v.optional()])),
  ...sceneFields,
})
  .refine((b) => Object.keys(b).length > 0, 'at least one field is required');

const acKindFields = {
  kind: z.enum(AC_KINDS),
  facing_deg: z.number().min(0).max(360).nullable(),
  mount_height_m: z.number().min(0.3).max(6).nullable(),
};
const acCreate = z.strictObject({
  code: z.string().trim().min(1).max(16),
  name: z.string().trim().min(1).max(64).optional(),
  x_m: coord,
  y_m: coord,
  kind: acKindFields.kind.optional(),
  facing_deg: acKindFields.facing_deg.optional(),
  mount_height_m: acKindFields.mount_height_m.optional(),
});
const acPatch = z.strictObject({
  code: z.string().trim().min(1).max(16).optional(),
  name: z.string().trim().min(1).max(64).optional(),
  x_m: coord.optional(),
  y_m: coord.optional(),
  active: z.union([z.literal(0), z.literal(1)]).optional(),
  kind: acKindFields.kind.optional(),
  facing_deg: acKindFields.facing_deg.optional(),
  mount_height_m: acKindFields.mount_height_m.optional(),
}).refine((b) => Object.keys(b).length > 0, 'at least one field is required');

// what the audit entry of a history wipe records (counts only)
const wipeCounts = ({ rawRows, minuteRows, gateways, calibrations }) => ({ rawRows, minuteRows, gateways, calibrations });

const REPO_ERRORS = new Set(['out_of_room', 'sensor_needs_room', 'room_not_found', 'ac_wall_required', 'invalid_mount_height', 'invalid_facing', 'invalid_gateway', 'reserved_name', 'wipe_not_allowed']);

const CONFLICTS = new Set(['room_archived', 'already_archived', 'gateway_exists']);

export function createDevicesRoutes({ devices, roomArchive, lifecycle, audit, requireAuth, requireRole, mqttUsername = null }) {
  const router = Router();
  const admin = [requireAuth, requireRole('admin')];
  const log = (req, action, detail) => audit.write({ userId: req.user.id, ip: req.ip ?? null, action, detail });

  // Wraps a handler so repo errors map to 400 (known codes) / 404 (not_found).
  const guard = (fn) => (req, res, next) => {
    try {
      fn(req, res, next);
    } catch (err) {
      if (REPO_ERRORS.has(err.message)) return res.status(400).json({ error: err.message });
      if (err.message === 'not_found') return res.status(404).json({ error: 'not_found' });
      if (CONFLICTS.has(err.message)) return res.status(409).json({ error: err.message });
      next(err);
    }
  };
  // `live`: editing endpoints refuse an archived centre (409 room_archived); reads still return it.
  const roomOr404 = (req, res, { live = false } = {}) => {
    const room = devices.getRoom(req.valid.params.id);
    if (!room) res.status(404).json({ error: 'not_found' });
    else if (live && room.archived_at != null) {
      res.status(409).json({ error: 'room_archived' });
      return null;
    }
    return room;
  };

  router.get('/sensors', requireAuth, validate({ query: sensorQuery }), (req, res) => {
    const { roomId, state } = req.valid.query;
    res.json({ sensors: devices.listSensors({ roomId, state }) });
  });
  // What "ล้างประวัติเดิมของเซนเซอร์นี้" would delete (shown in the add form). A MAC / id that is not in the system: exists = false.
  router.get('/sensors/history-info', ...admin, validate({ query: historyQuery }), (req, res) => {
    const { mac, id: sid } = req.valid.query;
    const sensor = mac !== undefined ? devices.getSensorByMac(mac) : devices.getSensor(sid);
    if (!sensor) return res.json({ exists: false, hasHistory: false });
    // Only a deleted MAC, or a deleted one heard again (old_history), has a history worth asking about: the readings of a first
    // discovery are not "old". An already added sensor cannot be added again.
    const h = devices.sensorHistory(sensor.id);
    const relevant = sensor.deleted_at != null || (sensor.registered === 0 && sensor.old_history === 1);
    res.json({ exists: true, sensorId: sensor.id, deleted: sensor.deleted_at != null, ...h, hasHistory: relevant && h.hasHistory });
  });
  router.get('/gateways', requireAuth, (req, res) => res.json({
    gateways: devices.listGateways().map((g) => ({ ...g, mqtt: devices.getGatewayMqttInfo(g.id) })),
  }));
  // Which gateways hear this sensor (last RSSI, the one whose readings are used).
  router.get('/sensors/:id/gateways', requireAuth, validate({ params: idParams }), (req, res) => {
    if (!devices.getSensor(req.valid.params.id)) return res.status(404).json({ error: 'not_found' });
    res.json({ gateways: devices.listSensorGateways(req.valid.params.id) });
  });
  // Live centres only: a deleted (archived) centre is never listed, only reachable by id for its history.
  router.get('/rooms', requireAuth, (req, res) => res.json({ rooms: devices.listRooms() }));
  router.get('/rooms/:id', requireAuth, validate({ params: idParams }), (req, res) => {
    const room = roomOr404(req, res);
    if (room) res.json({ room });
  });
  // Numbers shown in the "ลบศูนย์" confirm dialog.
  router.get('/rooms/:id/archive-preview', ...admin, validate({ params: idParams }), guard((req, res) => {
    res.json(roomArchive.preview(req.valid.params.id));
  }));
  router.get('/rooms/:id/ac-units', requireAuth, validate({ params: idParams }), (req, res) => {
    if (roomOr404(req, res)) res.json({ acUnits: devices.listAcUnits(req.valid.params.id) });
  });

  router.post('/sensors', ...admin, validate({ body: sensorCreate }), guard((req, res) => {
    const { name, mac, roomId = null, wipeHistory = false } = req.valid.body;
    if (roomId != null && !devices.getRoom(roomId)) throw new Error('room_not_found');
    const existing = devices.getSensorByMac(mac);
    if (existing && existing.deleted_at == null) return res.status(409).json({ error: 'mac_taken', sensorId: existing.id, state: existing.state });
    // a MAC deleted earlier comes back as the same record (its history stays) instead of mac_taken
    const { sensor, wiped } = lifecycle.createSensor({ mac, name, roomId, wipeHistory });
    log(req, existing ? 'devices.sensor.restore' : 'devices.sensor.create', { id: sensor.id, mac, roomId });
    if (wiped) log(req, 'devices.sensor.wipe_history', { id: sensor.id, mac, ...wipeCounts(wiped) });
    res.status(201).json({ sensor });
  }));

  router.patch('/sensors/:id', ...admin, validate({ params: idParams, body: sensorPatch }), guard((req, res) => {
    const b = req.valid.body;
    if (b.roomId != null && !devices.getRoom(b.roomId)) throw new Error('room_not_found');
    const { sensor, closedIncidents, wiped } = lifecycle.updateSensor(req.valid.params.id, b, req.user.id);
    log(req, 'devices.sensor.update', { id: sensor.id, fields: Object.keys(b).filter((k) => k !== 'wipeHistory'), ...(closedIncidents.length && { closedIncidents }) });
    if (wiped) log(req, 'devices.sensor.wipe_history', { id: sensor.id, mac: sensor.mac, ...wipeCounts(wiped) });
    res.json({ sensor });
  }));

  // "ลบเซนเซอร์": hard delete when it never had any data, otherwise soft delete (history is kept, shown as "(ลบแล้ว)").
  router.delete('/sensors/:id', ...admin, validate({ params: idParams }), guard((req, res) => {
    const { mode, closedIncidents, sensor } = lifecycle.deleteSensor(req.valid.params.id, req.user.id);
    log(req, 'devices.sensor.delete', { id: sensor.id, mac: sensor.mac, name: sensor.name, mode, closedIncidents });
    res.json({ mode, closedIncidents: closedIncidents.length });
  }));

  // Gateways: add, name, MQTT password, delete ("ลบ gateway": no way back).
  // Add a gateway before it is installed, so its MQTT password exists before it first connects.
  router.post('/gateways', ...admin, validate({ body: gatewayCreate }), guard((req, res) => {
    const { topic, name } = req.valid.body;
    if (mqttUsername && topic === mqttUsername) throw new Error('reserved_name'); // the backend's own MQTT user
    const gateway = devices.createGateway({ topic, name });
    log(req, 'devices.gateway.create', { id: gateway.id, topic: gateway.topic, name: gateway.name });
    res.status(201).json({ gateway });
  }));
  // Makes (or replaces) the gateway's MQTT password. It is shown once in this response; only a salted hash is kept and the audit
  // entry never contains it.
  router.post('/gateways/:id/mqtt-password', ...admin, validate({ params: idParams, body: emptyBody }), guard((req, res) => {
    const id = req.valid.params.id;
    const gateway = devices.getGateway(id);
    if (!gateway) throw new Error('not_found');
    if (mqttUsername && gateway.topic === mqttUsername) throw new Error('reserved_name'); // would collide with the backend's passwd line
    const regenerated = devices.getGatewayMqttInfo(id).hasPassword;
    const password = generateMqttPassword();
    const { setAt } = devices.setGatewayMqttPassword(id, password);
    log(req, 'devices.gateway.mqtt_password', { id, topic: gateway.topic, regenerated });
    res.set('Cache-Control', 'no-store').json({ username: gateway.topic, password, setAt });
  }));
  router.patch('/gateways/:id', ...admin, validate({ params: idParams, body: gatewayPatch }), guard((req, res) => {
    const gateway = lifecycle.renameGateway(req.valid.params.id, req.valid.body.name);
    log(req, 'devices.gateway.rename', { id: gateway.id, topic: gateway.topic, name: gateway.name });
    res.json({ gateway });
  }));
  // Revokes its MQTT login, closes its incidents, unlinks its sensors and hides it. There is no restore.
  router.delete('/gateways/:id', ...admin, validate({ params: idParams }), guard((req, res) => {
    const { gateway, closedIncidents, unlinkedSensors } = lifecycle.deleteGateway(req.valid.params.id, req.user.id);
    log(req, 'devices.gateway.delete', { id: gateway.id, topic: gateway.topic, name: gateway.name, closedIncidents, unlinkedSensors });
    res.json({ closedIncidents: closedIncidents.length, unlinkedSensors });
  }));

  router.post('/rooms', ...admin, validate({ body: roomCreate }), (req, res) => {
    const room = devices.createRoom(req.valid.body);
    log(req, 'devices.room.create', { id: room.id, name: room.name });
    res.status(201).json({ room });
  });
  router.patch('/rooms/:id', ...admin, validate({ params: idParams, body: roomPatch }), (req, res) => {
    if (!roomOr404(req, res, { live: true })) return;
    const acBefore = new Map(devices.listAcUnits(req.valid.params.id).map((a) => [a.id, a]));
    const room = devices.updateRoom(req.valid.params.id, req.valid.body);
    log(req, 'devices.room.update', { id: room.id, fields: Object.keys(req.valid.body) });
    // a resize can move wall ACs back onto their wall (repo.updateRoom) — audit each AC that changed
    for (const ac of devices.listAcUnits(room.id)) {
      const old = acBefore.get(ac.id);
      const fields = old ? ['x_m', 'y_m', 'facing_deg', 'mount_height_m'].filter((k) => old[k] !== ac[k]) : [];
      if (fields.length) log(req, 'devices.ac.update', { id: ac.id, roomId: room.id, fields, reason: 'room_resize' });
    }
    res.json({ room });
  });
  router.put('/rooms/:id/hours', ...admin, validate({ params: idParams, body: hoursBody }), (req, res) => {
    if (!roomOr404(req, res, { live: true })) return;
    const room = devices.setRoomHours(req.valid.params.id, req.valid.body.hours);
    log(req, 'devices.room.hours', { id: room.id, weekdays: room.hours.map((h) => h.weekday) });
    res.json({ room });
  });

  // Soft delete: the centre is hidden, its sensors unassigned, its open incidents closed. Nothing is deleted.
  router.post('/rooms/:id/archive', ...admin, validate({ params: idParams, body: emptyBody }), guard((req, res) => {
    const { room, closedIncidents, unassignedSensors } = roomArchive.archive(req.valid.params.id, req.user.id);
    log(req, 'devices.room.archive', { id: room.id, name: room.name, closedIncidents, unassignedSensors });
    res.json({ room });
  }));

  router.post('/rooms/:id/ac-units', ...admin, validate({ params: idParams, body: acCreate }), guard((req, res) => {
    if (!roomOr404(req, res, { live: true })) return;
    const ac = devices.createAcUnit({ roomId: req.valid.params.id, ...req.valid.body });
    log(req, 'devices.ac.create', { id: ac.id, roomId: ac.room_id, code: ac.code, kind: ac.kind });
    res.status(201).json({ acUnit: ac });
  }));
  // an AC of an archived centre is read-only too (its history and plan stay as they were)
  const acInLiveRoom = (req, res) => {
    const ac = devices.getAcUnit(req.valid.params.id);
    if (!ac) { res.status(404).json({ error: 'not_found' }); return false; }
    if (devices.getRoom(ac.room_id)?.archived_at != null) { res.status(409).json({ error: 'room_archived' }); return false; }
    return true;
  };
  router.patch('/ac-units/:id', ...admin, validate({ params: idParams, body: acPatch }), guard((req, res) => {
    if (!acInLiveRoom(req, res)) return;
    const { acUnit: ac, closedIncidents } = lifecycle.updateAc(req.valid.params.id, req.valid.body, req.user.id);
    log(req, 'devices.ac.update', { id: ac.id, fields: Object.keys(req.valid.body), ...(closedIncidents.length && { closedIncidents }) });
    res.json({ acUnit: ac });
  }));
  router.delete('/ac-units/:id', ...admin, validate({ params: idParams }), (req, res) => {
    if (!acInLiveRoom(req, res)) return;
    const { closedIncidents } = lifecycle.deleteAc(req.valid.params.id, req.user.id);
    log(req, 'devices.ac.delete', { id: req.valid.params.id, ...(closedIncidents.length && { closedIncidents }) });
    res.status(204).end();
  });

  return router;
}
