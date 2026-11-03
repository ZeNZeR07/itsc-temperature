import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { heatmapGrid } from './heatmap.js';

const MIN = 60000;
// Estimates/readings older than this are treated as "no data": sensors went quiet, never show stale values as current.
const STALE_MS = 5 * MIN;

// An AC estimate is "enough" to show as a number when at least one AC rule would use it (confidence >= its
// min_confidence). Below that the UI shows "~ ข้อมูลไม่พอ": the AC is too far from every sensor.
const AC_RULES = ['ac_zone_hotter', 'ac_baseline_dev', 'ac_slow_cooldown'];
const DEFAULT_MIN_CONFIDENCE = 0.3;

const roomParams = z.object({ id: z.coerce.number().int().positive() });
const heatmapQuery = z.object({ ts: z.coerce.number().int().nonnegative().optional() });

export function createAnalysisRoutes({ db, devices, settings, clock, requireAuth }) {
  const router = Router();
  router.use(requireAuth);

  const latestEstimateTs = db.prepare(`SELECT MAX(ts_min) AS ts FROM ac_estimates_1m
    WHERE ac_id IN (SELECT id FROM ac_units WHERE room_id = ? AND active = 1)`);
  const estimatesAt = db.prepare(`SELECT a.id AS acId, a.code, a.name, a.x_m, a.y_m, e.est_temp, e.confidence
    FROM ac_estimates_1m e JOIN ac_units a ON a.id = e.ac_id
    WHERE a.room_id = ? AND a.active = 1 AND e.ts_min = ? ORDER BY a.x_m, a.id`);
  const latestReadingTs = db.prepare(`SELECT MAX(m.ts_min) AS ts FROM readings_1m m JOIN sensors s ON s.id = m.sensor_id
    WHERE s.room_id = ? AND s.state = 'active' AND s.x_m IS NOT NULL AND s.y_m IS NOT NULL`);
  const pointsAt = db.prepare(`SELECT s.x_m AS x, s.y_m AS y, m.avg AS value FROM sensors s
    JOIN readings_1m m ON m.sensor_id = s.id
    WHERE s.room_id = ? AND s.state = 'active' AND s.x_m IS NOT NULL AND s.y_m IS NOT NULL AND m.ts_min = ?`);

  const ruleParams = db.prepare(`SELECT params FROM alert_rules WHERE rule_key IN (${AC_RULES.map(() => '?').join(',')})`);
  function minConfidence() {
    const values = ruleParams.all(...AC_RULES)
      .map((r) => { try { return JSON.parse(r.params).min_confidence; } catch { return undefined; } })
      .filter((v) => Number.isFinite(v));
    return values.length ? Math.min(...values) : DEFAULT_MIN_CONFIDENCE;
  }

  const fresh = (ts) => ts !== null && ts !== undefined && clock.now() - ts <= STALE_MS;

  router.get('/:id/estimates/latest', validate({ params: roomParams }), (req, res) => {
    const roomId = req.valid.params.id;
    if (!devices.getRoom(roomId)) return res.status(404).json({ error: 'not_found' });
    const ts = latestEstimateTs.get(roomId).ts;
    if (!fresh(ts)) return res.json({ tsMin: null, acUnits: [] });
    const min = minConfidence();
    res.json({ tsMin: ts, acUnits: estimatesAt.all(roomId, ts).map((a) => ({ ...a, enough: a.confidence >= min })) });
  });

  router.get('/:id/heatmap', validate({ params: roomParams, query: heatmapQuery }), (req, res) => {
    const roomId = req.valid.params.id;
    const room = devices.getRoom(roomId);
    if (!room) return res.status(404).json({ error: 'not_found' });
    const requested = req.valid.query.ts;
    let tsMin;
    if (requested !== undefined) {
      tsMin = Math.floor(requested / MIN) * MIN;
    } else {
      const latest = latestReadingTs.get(roomId).ts;
      tsMin = fresh(latest) ? latest : null;
    }
    const points = tsMin === null ? [] : pointsAt.all(roomId, tsMin);
    const grid = heatmapGrid(points, { width_m: room.width_m, depth_m: room.depth_m, power: settings.get('idw_power') ?? 2 });
    res.json({ tsMin, ...grid });
  });

  return router;
}
