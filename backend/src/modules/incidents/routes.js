import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';

const STATES = ['open', 'technician_requested', 'auto_resolved', 'resolved'];
const idParams = z.object({ id: z.coerce.number().int().positive() });
const noteField = z.string().trim().min(1).max(1000);
const actionBody = z.preprocess((v) => v ?? {}, z.strictObject({ note: noteField.optional() }));
const noteBody = z.strictObject({ note: noteField });
const listQuery = z.object({
  // 'active' = not closed yet (open + technician_requested) — the same set the dashboard card counts; 'closed' = auto_resolved + resolved
  state: z.enum([...STATES, 'active', 'closed']).optional(),
  type: z.string().min(1).max(64).optional(),
  roomId: z.coerce.number().int().positive().optional(),
  from: z.coerce.number().int().optional(),
  to: z.coerce.number().int().optional(),
  before: z.coerce.number().int().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

// telegramConfigured: () => true when the bot token and the chat id are set (a message for the technician can really be sent)
export function createIncidentsRoutes({ incidents, audit, requireAuth, requireRole, telegramConfigured = () => false, telegramBlocker = () => 'no_token' }) {
  const router = Router();
  router.use(requireAuth);
  const staffOnly = requireRole('staff', 'admin');

  router.get('/', validate({ query: listQuery }), (req, res) => {
    res.json({ incidents: incidents.list(req.valid.query) });
  });

  // Can "แจ้งช่าง" reach the technician by Telegram? The detail page warns before the button is pressed when it cannot.
  // ?id=<incident>: asks for that incident's rule (its destination may be "ไม่ส่ง Telegram"); without it: is any group set up at all
  router.get('/notify-channel', staffOnly, validate({ query: z.object({ id: z.coerce.number().int().positive().optional() }) }), (req, res) => {
    const type = req.valid.query.id ? incidents.get(req.valid.query.id)?.type : undefined;
    const telegram = telegramConfigured(type);
    // reason = why a message cannot be sent: 'rule_none' (the rule says "ไม่ส่ง Telegram") | 'no_token' | 'no_chat'; null when it can
    res.json({ telegram, reason: telegram ? null : telegramBlocker(type) });
  });

  router.get('/:id', validate({ params: idParams }), (req, res) => {
    const incident = incidents.get(req.valid.params.id);
    if (!incident) return res.status(404).json({ error: 'not_found' });
    res.json({ incident });
  });

  // Estimated AC temperature around an AC incident (ac / ac_zone only) for the detail-page graph.
  router.get('/:id/ac-graph', validate({ params: idParams }), (req, res) => {
    try {
      res.json(incidents.acGraph(req.valid.params.id));
    } catch (err) {
      if (err.message === 'not_found') return res.status(404).json({ error: 'not_found' });
      if (err.message === 'not_ac_incident') return res.status(400).json({ error: 'not_ac_incident' });
      throw err;
    }
  });

  // Runs a service action, mapping its domain errors to HTTP statuses.
  function action(name, run, bodySchema, extra) {
    router.post(`/:id/${name}`, staffOnly, validate({ params: idParams, body: bodySchema }), (req, res) => {
      const { id } = req.valid.params;
      try {
        run(id, req.user.id, req.valid.body.note);
      } catch (err) {
        if (err.message === 'not_found') return res.status(404).json({ error: 'not_found' });
        if (err.message === 'invalid_transition') return res.status(409).json({ error: 'invalid_transition' });
        throw err;
      }
      audit.write({ userId: req.user.id, ip: req.ip ?? null, action: `incidents.${name.replace('-', '_')}`, detail: { id } });
      res.json({ incident: incidents.get(id), ...(extra ? extra() : {}) });
    });
  }

  // the answer is read once so the saved channel and the reply agree
  router.post('/:id/request-technician', staffOnly, validate({ params: idParams, body: actionBody }), (req, res) => {
    const { id } = req.valid.params;
    const telegram = telegramConfigured(incidents.get(id)?.type);
    try {
      incidents.requestTechnician(id, req.user.id, req.valid.body.note, { telegram });
    } catch (err) {
      if (err.message === 'not_found') return res.status(404).json({ error: 'not_found' });
      if (err.message === 'invalid_transition') return res.status(409).json({ error: 'invalid_transition' });
      throw err;
    }
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'incidents.request_technician', detail: { id } });
    res.json({ incident: incidents.get(id), notified: { telegram } });
  });
  action('resolve', (id, uid, note) => incidents.resolve(id, uid, note), actionBody);
  action('notes', (id, uid, note) => incidents.addNote(id, uid, note), noteBody);

  return router;
}
