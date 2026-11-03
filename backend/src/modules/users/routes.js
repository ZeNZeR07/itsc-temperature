import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';

const role = z.enum(['admin', 'staff', 'viewer']);
// bcrypt only uses the first 72 bytes, so reject longer passwords instead of silently truncating.
const password = z.string().min(10).refine((p) => Buffer.byteLength(p, 'utf8') <= 72, 'password too long (max 72 bytes)');
const displayName = z.string().trim().min(1).max(100);

const createBody = z.strictObject({
  username: z.string().regex(/^[a-z0-9._-]{3,32}$/),
  displayName,
  password,
  role,
});

const patchBody = z
  .strictObject({
    displayName: displayName.optional(),
    role: role.optional(),
    active: z.boolean().optional(),
    password: password.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'at least one field is required');

const idParams = z.object({ id: z.coerce.number().int().positive() });

export function createUsersRoutes({ users, sessions, audit, requireAuth, requireRole }) {
  const router = Router();
  router.use(requireAuth, requireRole('admin'));

  router.get('/', (req, res) => res.json({ users: users.list() }));

  router.post('/', validate({ body: createBody }), async (req, res) => {
    const b = req.valid.body;
    if (users.findByUsername(b.username)) return res.status(409).json({ error: 'username_taken' });
    const user = await users.create(b);
    audit.write({
      userId: req.user.id, ip: req.ip ?? null, action: 'users.create',
      detail: { id: user.id, username: user.username, role: user.role },
    });
    res.status(201).json({ user });
  });

  router.patch('/:id', validate({ params: idParams, body: patchBody }), async (req, res) => {
    const { id } = req.valid.params;
    const b = req.valid.body;
    if (id === req.user.id && ((b.role !== undefined && b.role !== 'admin') || b.active === false)) {
      return res.status(400).json({ error: 'cannot_modify_self' });
    }
    if (!users.findById(id)) return res.status(404).json({ error: 'not_found' });
    const user = await users.update(id, b);
    if (b.password !== undefined || b.active === false) sessions.destroyAllForUser(id);
    audit.write({
      userId: req.user.id, ip: req.ip ?? null, action: 'users.update',
      detail: { id, fields: Object.keys(b) },
    });
    res.json({ user });
  });

  return router;
}
