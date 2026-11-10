import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';

// Sane bounds for an indoor comfort band; the gap keeps min < max with a usable width.
export const TEMP_BOUNDS = { min: 0, max: 50, minGap: 1 };

const thresholdsBody = z
  .strictObject({
    temp_min: z.number().min(TEMP_BOUNDS.min).max(TEMP_BOUNDS.max),
    temp_max: z.number().min(TEMP_BOUNDS.min).max(TEMP_BOUNDS.max),
    // below this share of data coverage a "% in range" is shown as "ข้อมูลไม่พอ" (omitted = keep the stored value)
    coverage_min_pct: z.number().min(0).max(100).optional(),
  })
  .refine((b) => b.temp_max - b.temp_min >= TEMP_BOUNDS.minGap, {
    message: `temp_max must be at least ${TEMP_BOUNDS.minGap} °C above temp_min`,
    path: ['temp_max'],
  });

export function createSettingsRoutes({ settings, audit, requireAuth, requireRole }) {
  const router = Router();
  router.get('/public', (req, res) => res.json(settings.getPublic()));
  // The comfort range used by the temp_out_of_range rule, AC rule C, heatmap colours, reports and statistics.
  router.put('/thresholds', requireAuth, requireRole('admin'), validate({ body: thresholdsBody }), (req, res) => {
    const { temp_min, temp_max } = req.valid.body;
    const from = settings.getPublic();
    const coverage_min_pct = req.valid.body.coverage_min_pct ?? from.coverage_min_pct;
    if (from.temp_min === temp_min && from.temp_max === temp_max && from.coverage_min_pct === coverage_min_pct) return res.json(from); // nothing changed: no write, no audit
    settings.setMany({ temp_min, temp_max, coverage_min_pct });
    const to = settings.getPublic();
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'settings.thresholds', detail: { from, to } });
    res.json(to);
  });
  return router;
}
