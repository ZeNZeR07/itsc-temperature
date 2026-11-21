import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { createMinConfidence } from './min-confidence.js';

const MIN = 60000;
const DAY = 24 * 60 * MIN;
// Same freshness rule as /rooms/:id/estimates/latest: older estimates are never shown as current.
const STALE_MS = 5 * MIN;
const NEARBY_SENSORS = 3;
const LATEST_INCIDENTS = 5;

const idParams = z.object({ id: z.coerce.number().int().positive() });
const round2 = (v) => Math.round(v * 100) / 100;

/**
 * GET /ac-units/:id/stats — read-only data for the floor-plan AC detail panel (any logged-in role):
 * the AC, its nearest sensors, the estimate (or the reason there is none) and incident counts for 7 / 30 days.
 * The estimate's confidence is used internally only (`enough`); it is never returned.
 *
 * `reason` (null when there is a usable estimate): no_sensors (room has no placed sensor) · no_online_sensors
 * (sensors placed but none reporting) · no_estimate (no fresh estimate yet) · too_far (every online sensor is too far).
 */
export function createAcStatsRoutes({ db, devices, readings, clock, requireAuth }) {
  const router = Router();
  const minConfidence = createMinConfidence(db);

  const latestEstimate = db.prepare(`SELECT ts_min, est_temp, confidence FROM ac_estimates_1m
    WHERE ac_id = ? ORDER BY ts_min DESC LIMIT 1`);
  // incidents of this AC: its own ('ac') or one of the ACs of a zone incident ('ac_zone' lists them in detail.acIds)
  const AC_MATCH = `((i.target_kind IN ('ac','ac_zone') AND i.target_id = @id)
    OR (i.target_kind = 'ac_zone' AND i.detail IS NOT NULL AND json_valid(i.detail)
      AND EXISTS (SELECT 1 FROM json_each(i.detail, '$.acIds') j WHERE j.value = @id)))`;
  const counts = db.prepare(`SELECT COALESCE(SUM(i.opened_at >= @d7), 0) AS c7, COUNT(*) AS c30
    FROM incidents i WHERE ${AC_MATCH} AND i.opened_at >= @d30`);
  const latestIncidents = db.prepare(`SELECT i.id, i.type, i.state, i.opened_at FROM incidents i
    WHERE ${AC_MATCH} ORDER BY i.opened_at DESC, i.id DESC LIMIT ${LATEST_INCIDENTS}`);

  router.get('/:id/stats', requireAuth, validate({ params: idParams }), (req, res) => {
    const ac = devices.getAcUnit(req.valid.params.id);
    if (!ac || ac.active === 0) return res.status(404).json({ error: 'not_found' });
    const room = devices.getRoom(ac.room_id);
    const now = clock.now();

    const placed = readings.latest({ roomId: ac.room_id }).sensors
      .filter((s) => s.state === 'active' && s.x_m != null && s.y_m != null)
      .map((s) => ({ ...s, d: Math.hypot(s.x_m - ac.x_m, s.y_m - ac.y_m) }))
      .sort((a, b) => a.d - b.d || a.sensorId - b.sensorId);
    const nearestSensors = placed.slice(0, NEARBY_SENSORS).map((s) => ({
      sensorId: s.sensorId, name: s.name, distance_m: round2(s.d), online: s.online, neverReported: s.neverReported === true, temp: s.online ? s.temp : null, simulated: s.simulated === true,
    }));

    let estimate = null;
    let reason = null;
    if (!placed.length) reason = 'no_sensors';
    else if (!placed.some((s) => s.online)) reason = 'no_online_sensors';
    else {
      const e = latestEstimate.get(ac.id);
      if (!e || now - e.ts_min > STALE_MS) reason = 'no_estimate';
      else if (e.confidence < minConfidence()) reason = 'too_far';
      else estimate = { tsMin: e.ts_min, est_temp: e.est_temp, enough: true };
    }

    const args = { id: ac.id, d7: now - 7 * DAY, d30: now - 30 * DAY };
    const c = counts.get(args);
    res.json({
      acId: ac.id, code: ac.code, name: ac.name, roomId: ac.room_id, roomName: room?.name ?? null,
      x_m: ac.x_m, y_m: ac.y_m, kind: ac.kind, facing_deg: ac.facing_deg, mount_height_m: ac.mount_height_m,
      estimate, reason, nearestSensors,
      incidents: { count7d: c.c7, count30d: c.c30, latest: latestIncidents.all({ id: ac.id }) },
    });
  });

  return router;
}
