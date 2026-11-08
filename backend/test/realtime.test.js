import { test, expect, afterEach } from 'vitest';
import http from 'node:http';
import { io as connect } from 'socket.io-client';
import pino from 'pino';
import { openDb, runMigrations } from '../src/core/db.js';
import { createAppContext } from '../src/app.js';
import { createEventBus } from '../src/core/eventBus.js';
import { attachSocket } from '../src/modules/realtime/socket.js';
import { baseConfig, PW } from './http/helpers.js';

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()();
});

async function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const config = baseConfig();
  const { app, services } = createAppContext({ db, config, logger: pino({ level: 'silent' }), bcryptRounds: 4 });
  await services.users.create({ username: 'viewer', displayName: 'V', password: PW, role: 'viewer' });
  const login = await services.auth.login('viewer', PW, '127.0.0.1');
  const bus = createEventBus();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const io = attachSocket(server, { sessions: services.sessions, users: services.users, bus, publicBaseUrl: config.publicBaseUrl });
  cleanups.push(async () => {
    io.close();
    db.close();
  });
  return { url: `http://127.0.0.1:${server.address().port}`, bus, sid: login.sessionId };
}

test('socket without a session cookie is rejected as unauthenticated', async () => {
  const { url } = await setup();
  const c = connect(url, { reconnection: false, transports: ['websocket'] });
  cleanups.push(async () => c.close());
  const err = await new Promise((resolve) => c.on('connect_error', resolve));
  expect(err.message).toBe('unauthenticated');
});

test('socket with a valid cookie receives relayed bus events', async () => {
  const { url, bus, sid } = await setup();
  const c = connect(url, { reconnection: false, transports: ['websocket'], extraHeaders: { cookie: `sid=${sid}` } });
  cleanups.push(async () => c.close());
  await new Promise((resolve, reject) => { c.on('connect', resolve); c.on('connect_error', reject); });
  const got = new Promise((resolve) => c.on('reading:new', resolve));
  bus.emit('reading.corrected', { sensorId: 3, mac: 'secret', ts: 10, temp: 24.1, temp_raw: 24, humidity: 50, battery: 90, rssi: -60 });
  expect(await got).toEqual({ sensorId: 3, ts: 10, temp: 24.1, humidity: 50, battery: 90, rssi: -60 });
  const mq = new Promise((resolve) => c.on('system:mqtt', resolve));
  bus.emit('mqtt.status', { connected: true });
  expect(await mq).toEqual({ connected: true });
  const rv = new Promise((resolve) => c.on('gateway:revived', resolve));
  bus.emit('gateway.revived', { gatewayId: 2, topic: 'gw_2' });
  expect(await rv).toEqual({ gatewayId: 2, topic: 'gw_2' });
});
