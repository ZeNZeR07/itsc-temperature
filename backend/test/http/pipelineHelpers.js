import request from 'supertest';
import pino from 'pino';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createEventBus } from '../../src/core/eventBus.js';
import { createFakeClock } from '../../src/core/clock.js';
import { createAppContext } from '../../src/app.js';
import { baseConfig, seedUsers, loginCookie } from './helpers.js';

// App context with injectable bus/clock, seeded admin/staff/viewer and one active sensor in room 1.
export async function makePipelineApp(configOver = {}) {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(Date.UTC(2026, 10, 3, 3, 0, 0));
  const ctx = createAppContext({
    db, bus, clock, config: baseConfig(configOver), logger: pino({ level: 'silent' }), bcryptRounds: 4,
  });
  await seedUsers(ctx.services.users);
  const cookies = {
    admin: await loginCookie(ctx.app, 'admin'),
    staff: await loginCookie(ctx.app, 'staff'),
    viewer: await loginCookie(ctx.app, 'viewer'),
  };
  const gw = ctx.services.devices.touchGateway('gw');
  const sensor = ctx.services.devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'โต๊ะกลาง' });
  ctx.services.devices.updateSensor(sensor.id, { roomId: 1, state: 'active' });
  return {
    ...ctx, db, bus, clock, cookies, sensor,
    as: (role) => (r) => r.set('Cookie', cookies[role]),
    request: () => request(ctx.app),
  };
}
