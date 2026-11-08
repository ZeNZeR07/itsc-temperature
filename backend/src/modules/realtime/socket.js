import { Server } from 'socket.io';

const RELAYS = [
  ['reading.corrected', 'reading:new', (p) => ({ sensorId: p.sensorId, ts: p.ts, temp: p.temp, humidity: p.humidity, battery: p.battery, rssi: p.rssi })],
  ['gateway.status', 'gateway:status', (p) => p],
  ['gateway.revived', 'gateway:revived', (p) => ({ gatewayId: p.gatewayId, topic: p.topic })],
  ['incident.changed', 'incident:changed', (p) => p],
  ['estimates.updated', 'estimates:updated', (p) => p],
  ['mqtt.status', 'system:mqtt', (p) => p],
];

function parseCookies(header) {
  const out = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || k in out) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[k] = part.slice(i + 1).trim(); }
  }
  return out;
}

export function attachSocket(httpServer, { sessions, users, bus, publicBaseUrl }) {
  const io = new Server(httpServer, {
    cors: { origin: new URL(publicBaseUrl).origin, credentials: true },
  });

  io.use((socket, next) => {
    const sid = parseCookies(socket.handshake.headers.cookie).sid;
    const session = sessions.get(sid);
    const user = session ? users.findById(session.userId) : null;
    if (!user || !user.active) return next(new Error('unauthenticated'));
    socket.data.userId = user.id;
    next();
  });

  const unsubs = RELAYS.map(([ev, out, map]) => bus.on(ev, (p) => io.emit(out, map(p))));
  io.on('close', () => unsubs.forEach((u) => u()));
  const origClose = io.close.bind(io);
  io.close = (...args) => {
    unsubs.forEach((u) => u());
    return origClose(...args);
  };
  return io;
}
