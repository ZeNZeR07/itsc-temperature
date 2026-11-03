import { test, expect } from 'vitest';
import { makePipelineApp } from './pipelineHelpers.js';

async function setup() {
  const e = await makePipelineApp();
  e.services.incidents.onSignal({
    ruleKey: 'temp_out_of_range', targetKind: 'sensor', targetId: e.sensor.id, signal: 'trigger', value: 28, detail: {},
  });
  const id = e.db.prepare('SELECT id FROM incidents').get().id;
  const get = (role, url) => e.as(role)(e.request().get(url));
  const post = (role, url, body = {}) => e.as(role)(e.request().post(url)).send(body);
  const base = `/api/incidents/${id}`;
  return { ...e, id, base, get, post };
}

test('unauthenticated requests get 401', async () => {
  const e = await setup();
  expect((await e.request().get('/api/incidents')).status).toBe(401);
  expect((await e.request().post(`${e.base}/resolve`).send({})).status).toBe(401);
});

test('Review Focus 5: viewer can read detail but every action endpoint answers 403', async () => {
  const e = await setup();
  const detail = await e.get('viewer', e.base);
  expect(detail.status).toBe(200);
  expect(detail.body.incident).toMatchObject({ id: e.id, state: 'open', target: { name: 'โต๊ะกลาง' } });
  expect(detail.body.incident.events).toHaveLength(1);
  expect((await e.get('viewer', '/api/incidents')).body.incidents).toHaveLength(1);
  for (const p of ['resolve', 'request-technician', 'notes']) {
    const r = await e.post('viewer', `${e.base}/${p}`, { note: 'x' });
    expect(r.status).toBe(403);
  }
  expect(e.db.prepare('SELECT state FROM incidents WHERE id = ?').get(e.id).state).toBe('open');
});

test('staff requests a technician then admin resolves; events and audit are written', async () => {
  const e = await setup();
  const t = await e.post('staff', `${e.base}/request-technician`, { note: 'โทรแล้ว' });
  expect(t.status).toBe(200);
  expect(t.body.incident.state).toBe('technician_requested');
  const r = await e.post('admin', `${e.base}/resolve`, {});
  expect(r.status).toBe(200);
  expect(r.body.incident.state).toBe('resolved');
  const detail = await e.get('viewer', e.base);
  expect(detail.body.incident.events.map((x) => x.action)).toEqual(['opened', 'technician_requested', 'resolved']);
  expect(detail.body.incident.events[1].note).toBe('โทรแล้ว');
  const actions = e.services.audit.list({ limit: 10 }).map((a) => a.action);
  expect(actions).toEqual(expect.arrayContaining(['incidents.request_technician', 'incidents.resolve']));
});

test('staff resolving an auto_resolved incident gets 409 invalid_transition', async () => {
  const e = await setup();
  e.services.incidents.onSignal({ ruleKey: 'temp_out_of_range', targetKind: 'sensor', targetId: e.sensor.id, signal: 'clear', value: 25, detail: {} });
  const r = await e.post('staff', `${e.base}/resolve`);
  expect(r.status).toBe(409);
  expect(r.body).toEqual({ error: 'invalid_transition' });
  expect((await e.post('staff', `${e.base}/request-technician`)).status).toBe(409);
});

test('missing incident → 404; bad id → 400', async () => {
  const e = await setup();
  expect((await e.get('viewer', '/api/incidents/999')).status).toBe(404);
  expect((await e.post('staff', '/api/incidents/999/resolve')).status).toBe(404);
  expect((await e.get('viewer', '/api/incidents/abc')).status).toBe(400);
});

test('notes: staff adds a note; empty, missing or oversized note → 400', async () => {
  const e = await setup();
  expect((await e.post('staff', `${e.base}/notes`, { note: 'ตรวจแล้ว' })).status).toBe(200);
  expect((await e.post('staff', `${e.base}/notes`, { note: '' })).status).toBe(400);
  expect((await e.post('staff', `${e.base}/notes`, {})).status).toBe(400);
  expect((await e.post('staff', `${e.base}/notes`, { note: 'x'.repeat(1001) })).status).toBe(400);
  const d = await e.get('viewer', e.base);
  expect(d.body.incident.events.at(-1)).toMatchObject({ action: 'note', note: 'ตรวจแล้ว' });
});

test('list filters by state, type and room; bad filter → 400', async () => {
  const e = await setup();
  expect((await e.get('viewer', '/api/incidents?state=resolved')).body.incidents).toHaveLength(0);
  expect((await e.get('viewer', '/api/incidents?state=open&type=temp_out_of_range&roomId=1')).body.incidents).toHaveLength(1);
  expect((await e.get('viewer', '/api/incidents?roomId=2')).body.incidents).toHaveLength(0);
  expect((await e.get('viewer', '/api/incidents?state=bogus')).status).toBe(400);
});

test('state=active lists open and technician_requested together (what the dashboard counts)', async () => {
  const e = await setup();
  await e.post('staff', `${e.base}/request-technician`, {});
  expect((await e.get('viewer', '/api/incidents?state=open')).body.incidents).toHaveLength(0);
  expect((await e.get('viewer', '/api/incidents?state=active&roomId=1')).body.incidents).toHaveLength(1);
  await e.post('staff', `${e.base}/resolve`, {});
  expect((await e.get('viewer', '/api/incidents?state=active')).body.incidents).toHaveLength(0);
});

test('changes made over HTTP are emitted as incident.changed on the shared bus', async () => {
  const e = await setup();
  const seen = [];
  e.bus.on('incident.changed', (p) => seen.push(p));
  await e.post('staff', `${e.base}/resolve`);
  expect(seen).toEqual([{ id: e.id, state: 'resolved' }]);
});
