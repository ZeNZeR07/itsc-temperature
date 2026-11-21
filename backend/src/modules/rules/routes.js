import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { NOTIFY_TO, notifyToOf, chatsOf } from '../notifier/routing.js';

const pos = z.number().positive();
const posInt = z.number().int().positive();
const unit = z.number().min(0).max(1);
const pct = z.number().positive().max(100);

// flap protection (offline rules): 0 switches the feature off. Defaults let a stored row from before migration 016 still validate.
const reopenMin = z.number().int().min(0).max(1440).default(10);
const notifyWindowMin = z.number().int().min(0).max(1440).default(10);

// One strict schema per seeded rule key; params may be sent partially and are merged with the stored ones.
export const RULE_PARAMS = {
  temp_out_of_range: z.strictObject({ consecutive_min: posInt }),
  // never_grace_min: a sensor that has never reported (still being installed) may stay silent this long after it was added
  // before an incident opens (0 = no grace). The default lets a row from before migration 021 still validate.
  sensor_offline: z.strictObject({
    after_s: posInt, reopen_within_min: reopenMin, notify_window_min: notifyWindowMin, never_grace_min: z.number().int().min(0).max(1440).default(60),
  }),
  gateway_offline: z.strictObject({
    after_s: posInt, grace_s: z.number().int().min(0).max(3600).default(120), reopen_within_min: reopenMin, notify_window_min: notifyWindowMin,
  }),
  low_battery: z.strictObject({ below_pct: pct, clear_pct: pct }).refine((p) => p.clear_pct >= p.below_pct, {
    message: 'clear_pct must be >= below_pct', path: ['clear_pct'],
  }),
  ac_zone_hotter: z.strictObject({
    delta_c: pos, duration_min: posInt, clear_delta_c: pos, clear_min: posInt, min_confidence: unit,
  }),
  ac_baseline_dev: z.strictObject({
    delta_c: pos, duration_min: posInt, baseline_days: posInt, window_min: posInt, min_days: posInt,
    clear_delta_c: pos, clear_min: posInt, min_confidence: unit,
  }),
  ac_slow_cooldown: z.strictObject({ after_open_min: posInt, min_confidence: unit }),
};

const keyParams = z.object({ key: z.string().min(1).max(64) });
const patchBody = z
  .strictObject({
    enabled: z.boolean().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
    repeat_max: z.number().int().min(0).max(10).optional(),
    repeat_interval_min: z.number().int().min(5).max(1440).optional(),
    // which Telegram group gets this rule's alerts (kept inside params.notify_to; a rule without one uses its default, see notifier/routing.js)
    notify_to: z.enum(NOTIFY_TO).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'at least one field is required');

// params without notify_to (it is a routing choice, not a tuning number) + the choice the rule really uses
const present = (row) => {
  const { notify_to: _stored, ...params } = JSON.parse(row.params);
  return { ...row, enabled: row.enabled === 1, params, notify_to: notifyToOf(JSON.parse(row.params), row.rule_key) };
};

export function createRulesRoutes({ db, audit, requireAuth, requireRole, settings }) {
  const router = Router();
  // staff may read (read-only admin pages); only admin may change rules
  router.use(requireAuth, requireRole('staff', 'admin'));
  const list = db.prepare('SELECT * FROM alert_rules ORDER BY rowid');
  const get = db.prepare('SELECT * FROM alert_rules WHERE rule_key = ?');
  const update = db.prepare(`UPDATE alert_rules SET enabled = @enabled, params = @params,
    repeat_max = @repeat_max, repeat_interval_min = @repeat_interval_min WHERE rule_key = @key`);

  // adminChatSet: the rules page says "no admin group yet: these go to the main group" (a yes/no, never the id)
  router.get('/', (req, res) => res.json({ rules: list.all().map(present), adminChatSet: Boolean(settings && chatsOf(settings).admin) }));

  router.patch('/:key', requireRole('admin'), validate({ params: keyParams, body: patchBody }), (req, res) => {
    const { key } = req.valid.params;
    const b = req.valid.body;
    const row = get.get(key);
    const schema = RULE_PARAMS[key];
    if (!row || !schema) return res.status(404).json({ error: 'not_found' });

    let params = JSON.parse(row.params);
    const stored = params.notify_to;
    delete params.notify_to; // the schemas below describe the tuning numbers only
    if (b.params !== undefined) {
      const r = schema.safeParse({ ...params, ...b.params });
      if (!r.success) {
        const issues = r.error.issues.map((i) => ({ in: 'body', path: ['params', ...i.path].join('.'), message: i.message }));
        return res.status(400).json({ error: 'validation_error', issues });
      }
      params = r.data;
    }
    const notifyTo = b.notify_to ?? stored;
    if (notifyTo !== undefined) params = { ...params, notify_to: notifyTo };
    update.run({
      key,
      enabled: (b.enabled ?? row.enabled === 1) ? 1 : 0,
      params: JSON.stringify(params),
      repeat_max: b.repeat_max ?? row.repeat_max,
      repeat_interval_min: b.repeat_interval_min ?? row.repeat_interval_min,
    });
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'rules.update', detail: { key, fields: Object.keys(b), ...(b.params ? { params: b.params } : {}), ...(b.notify_to ? { notify_to: b.notify_to } : {}) } });
    res.json({ rule: present(get.get(key)) });
  });

  return router;
}
