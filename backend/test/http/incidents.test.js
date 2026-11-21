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

// ---- t6-ac-incident-graph: GET /api/incidents/:id/ac-graph ----
const MINUTE = 60000;

async function acSetup() {
  const e = await makePipelineApp();
  const { devices } = e.services;
  const ac1 = devices.createAcUnit({ roomId: 1, code: 'A1', name: 'แอร์ 1', x_m: 2, y_m: 2 });
  const ac2 = devices.createAcUnit({ roomId: 1, code: 'A2', name: 'แอร์ 2', x_m: 4, y_m: 2 });
  devices.updateSensor(e.sensor.id, { roomId: 1, x_m: 3, y_m: 2, state: 'active' });
  const opened = e.clock.now();
  const addEst = (acId, ts, est, conf = 0.9) => e.db.prepare('INSERT INTO ac_estimates_1m(ts_min, ac_id, est_temp, confidence) VALUES (?,?,?,?)').run(ts, acId, est, conf);
  const addRead = (ts, avg) => e.db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?,?,?,?,?,1)').run(ts, e.sensor.id, avg, avg, avg);
  const get = (role, url) => e.as(role)(e.request().get(url));
  return { ...e, ac1, ac2, opened, addEst, addRead, get };
}

test('ac-graph: ac incident returns estimates + nearby sensor readings from 2h before opened to now, with no confidence', async () => {
  const e = await acSetup();
  e.services.incidents.onSignal({ ruleKey: 'ac_zone_hotter', targetKind: 'ac', targetId: e.ac1.id, signal: 'trigger', value: 28, detail: { roomId: 1, acIds: [e.ac1.id], codes: 'A1' } });
  const id = e.db.prepare('SELECT id FROM incidents').get().id;
  e.addEst(e.ac1.id, e.opened - 3 * 3600000, 22); // before the window → excluded
  e.addEst(e.ac1.id, e.opened - 3600000, 23);
  e.addEst(e.ac1.id, e.opened, 28);
  e.addEst(e.ac2.id, e.opened, 21); // other AC, not part of this incident
  e.addRead(e.opened, 25);
  const r = await e.get('viewer', `/api/incidents/${id}/ac-graph`);
  expect(r.status).toBe(200);
  expect(r.body.from).toBe(e.opened - 2 * 3600000);
  expect(r.body.to).toBe(e.opened);
  expect(r.body.acs).toHaveLength(1);
  expect(r.body.acs[0]).toMatchObject({ acId: e.ac1.id, code: 'A1' });
  expect(r.body.acs[0].points).toEqual([{ ts: e.opened - 3600000, est: 23, enough: true }, { ts: e.opened, est: 28, enough: true }]);
  expect(r.body.sensors).toHaveLength(1);
  expect(r.body.sensors[0].points).toEqual([{ ts: e.opened, avg: 25 }]);
  expect(JSON.stringify(r.body)).not.toMatch(/confidence/);
});

test('ac-graph: ac_zone uses every AC in detail.acIds; window ends at closed_at', async () => {
  const e = await acSetup();
  e.services.incidents.onSignal({ ruleKey: 'ac_zone_hotter', targetKind: 'ac_zone', targetId: e.ac1.id, signal: 'trigger', value: 28, detail: { roomId: 1, acIds: [e.ac1.id, e.ac2.id], codes: 'A1–A2' } });
  const id = e.db.prepare('SELECT id FROM incidents').get().id;
  await e.clock.advance(30 * MINUTE);
  await e.as('staff')(e.request().post(`/api/incidents/${id}/resolve`)).send({});
  const closed = e.db.prepare('SELECT closed_at FROM incidents').get().closed_at;
  e.addEst(e.ac1.id, e.opened + 10 * MINUTE, 27);
  e.addEst(e.ac2.id, e.opened + 10 * MINUTE, 26);
  e.addEst(e.ac1.id, closed + 60 * MINUTE, 20); // after close → excluded
  const r = await e.get('viewer', `/api/incidents/${id}/ac-graph`);
  expect(r.body.to).toBe(closed);
  expect(r.body.acs.map((a) => a.code)).toEqual(['A1', 'A2']);
  expect(r.body.acs[0].points).toEqual([{ ts: e.opened + 10 * MINUTE, est: 27, enough: true }]);
});

test('ac-graph: sensor incident → 400, missing → 404, unauthenticated → 401', async () => {
  const e = await setup();
  expect((await e.get('viewer', `${e.base}/ac-graph`)).status).toBe(400);
  expect((await e.get('viewer', '/api/incidents/999/ac-graph')).status).toBe(404);
  expect((await e.request().get(`${e.base}/ac-graph`)).status).toBe(401);
});

test('ac-graph: long windows are thinned into whole buckets (bucketMin minutes), averaging points inside each bucket', async () => {
  const e = await acSetup();
  e.services.incidents.onSignal({ ruleKey: 'ac_zone_hotter', targetKind: 'ac', targetId: e.ac1.id, signal: 'trigger', value: 28, detail: { roomId: 1, acIds: [e.ac1.id], codes: 'A1' } });
  const id = e.db.prepare('SELECT id FROM incidents').get().id;
  // opened 22 h ago → window 24 h = 1440 min → 3-minute buckets (≤ 600 points per line)
  e.db.prepare('UPDATE incidents SET opened_at = ? WHERE id = ?').run(e.opened - 22 * 3600000, id);
  const b = 3 * MINUTE;
  const t = Math.ceil((e.opened - 3600000) / b) * b;
  e.addEst(e.ac1.id, t, 20);
  e.addEst(e.ac1.id, t + MINUTE, 22);
  e.addEst(e.ac1.id, t + 2 * MINUTE, 24);
  const r = await e.get('viewer', `/api/incidents/${id}/ac-graph`);
  expect(r.body.bucketMin).toBe(3);
  expect(r.body.acs[0].points).toEqual([{ ts: t, est: 22, enough: true }]);
});

test('ac-graph: low-confidence estimates are withheld (est null, enough false) and no confidence number leaks', async () => {
  const e = await acSetup();
  e.services.incidents.onSignal({ ruleKey: 'ac_zone_hotter', targetKind: 'ac', targetId: e.ac1.id, signal: 'trigger', value: 28, detail: { roomId: 1, acIds: [e.ac1.id], codes: 'A1' } });
  const id = e.db.prepare('SELECT id FROM incidents').get().id;
  e.addEst(e.ac1.id, e.opened - 2 * MINUTE, 24, 0.9);
  e.addEst(e.ac1.id, e.opened - MINUTE, 31, 0.1); // below min_confidence (0.3)
  const r = await e.get('viewer', `/api/incidents/${id}/ac-graph`);
  expect(r.body.acs[0].points).toEqual([
    { ts: e.opened - 2 * MINUTE, est: 24, enough: true },
    { ts: e.opened - MINUTE, est: null, enough: false },
  ]);
  expect(JSON.stringify(r.body)).not.toMatch(/confidence|conf"/);
  expect(JSON.stringify(r.body)).not.toMatch(/31/);
});

// g2-gateway-incidents P8: the answer to แจ้งช่าง says whether a Telegram message was really queued, so the page can tell the staff
// to phone the technician when it was not.
async function withIncident(configOver) {
  const e = await makePipelineApp(configOver);
  e.services.incidents.onSignal({ ruleKey: 'temp_out_of_range', targetKind: 'sensor', targetId: e.sensor.id, signal: 'trigger', value: 28, detail: {} });
  const id = e.db.prepare('SELECT id FROM incidents').get().id;
  return { ...e, id };
}

test('request-technician says "telegram: false" when Telegram is not set up (nothing is queued for the technician)', async () => {
  const e = await withIncident({});
  const r = await e.as('staff')(e.request().post(`/api/incidents/${e.id}/request-technician`)).send({ note: 'โทรแล้ว' });
  expect(r.status).toBe(200);
  expect(r.body.notified).toEqual({ telegram: false });
  expect(r.body.incident.state).toBe('technician_requested');
  expect((await e.as('staff')(e.request().get('/api/incidents/notify-channel'))).body).toEqual({ telegram: false, reason: 'no_token' });
});

test('request-technician says "telegram: true" when the bot token and chat id are set; notify-channel is staff/admin only', async () => {
  const e = await withIncident({ telegramBotToken: 'T' });
  e.services.settings.set('telegram_chat_id', '-100123');
  expect((await e.as('staff')(e.request().get('/api/incidents/notify-channel'))).body).toEqual({ telegram: true, reason: null });
  expect((await e.as('admin')(e.request().get('/api/incidents/notify-channel'))).status).toBe(200);
  expect((await e.as('viewer')(e.request().get('/api/incidents/notify-channel'))).status).toBe(403);
  expect((await e.request().get('/api/incidents/notify-channel')).status).toBe(401);
  const r = await e.as('admin')(e.request().post(`/api/incidents/${e.id}/request-technician`)).send({});
  expect(r.body.notified).toEqual({ telegram: true });
  // the other actions do not claim anything about Telegram
  const done = await e.as('admin')(e.request().post(`/api/incidents/${e.id}/resolve`)).send({});
  expect(done.body.notified).toBeUndefined();
});

test('list accepts state=closed (and rejects unknown states)', async () => {
  const e = await setup();
  expect((await e.get('viewer', '/api/incidents?state=closed')).body.incidents).toHaveLength(0);
  expect((await e.get('viewer', '/api/incidents?state=active')).body.incidents).toHaveLength(1);
  expect((await e.get('viewer', '/api/incidents?state=bogus')).status).toBe(400);
});

test('g2 fix: the timeline event of แจ้งช่าง keeps how it was sent (channel none / telegram) so a reload or another staff still sees it', async () => {
  const none = await withIncident({});
  await none.as('staff')(none.request().post(`/api/incidents/${none.id}/request-technician`)).send({});
  const d1 = await none.as('viewer')(none.request().get(`/api/incidents/${none.id}`));
  expect(d1.body.incident.events.find((x) => x.action === 'technician_requested').channel).toBe('none');

  const tg = await withIncident({ telegramBotToken: 'T' });
  tg.services.settings.set('telegram_chat_id', '-100123');
  await tg.as('staff')(tg.request().post(`/api/incidents/${tg.id}/request-technician`)).send({});
  const d2 = await tg.as('viewer')(tg.request().get(`/api/incidents/${tg.id}`));
  expect(d2.body.incident.events.find((x) => x.action === 'technician_requested').channel).toBe('telegram');
});

// ---- g7-telegram-wording part 2: "can the technician message be sent?" follows the rule's destination ----
test('g7: the technician channel follows the rule: "ไม่ส่ง Telegram" -> not sent; a main-only rule needs the main group; admin falls back to main', async () => {
  const e = await withIncident({ telegramBotToken: 'T' });
  const channel = async () => (await e.as('staff')(e.request().get(`/api/incidents/notify-channel?id=${e.id}`))).body.telegram;
  const reason = async () => (await e.as('staff')(e.request().get(`/api/incidents/notify-channel?id=${e.id}`))).body.reason;
  expect(await channel()).toBe(false); // nothing configured
  expect(await reason()).toBe('no_chat'); // the token is there; no group yet
  e.services.settings.set('telegram_admin_chat_id', '-100777'); // only the admin group: the temperature rule (main) still has nowhere to go
  expect(await channel()).toBe(false);
  expect(await reason()).toBe('no_chat');
  e.services.settings.set('telegram_chat_id', '-100123');
  expect(await channel()).toBe(true);
  expect(await reason()).toBeNull();
  e.db.prepare("UPDATE alert_rules SET params = json_set(params, '$.notify_to', 'none') WHERE rule_key = 'temp_out_of_range'").run();
  expect(await channel()).toBe(false);
  expect(await reason()).toBe('rule_none'); // a deliberate choice of the rule, not a missing setup
  const r = await e.as('staff')(e.request().post(`/api/incidents/${e.id}/request-technician`)).send({});
  expect(r.body.notified).toEqual({ telegram: false }); // the web still records it; the timeline says nobody was messaged
  expect(r.body.incident.events.at(-1).channel).toBe('none');
});

test('g7 fix: notify-channel names the one real reason: no_token (no bot) / rule_none beats a missing token', async () => {
  const e = await withIncident({});
  const get = async () => (await e.as('staff')(e.request().get(`/api/incidents/notify-channel?id=${e.id}`))).body;
  expect(await get()).toEqual({ telegram: false, reason: 'no_token' });
  e.db.prepare("UPDATE alert_rules SET params = json_set(params, '$.notify_to', 'none') WHERE rule_key = 'temp_out_of_range'").run();
  expect(await get()).toEqual({ telegram: false, reason: 'rule_none' });
});

test('a sensor incident says whether its target is a simulated sensor (MAC 02:51:4d…), without sending the MAC', async () => {
  const e = await setup();
  expect((await e.get('viewer', e.base)).body.incident.target.simulated).toBe(false);
  e.db.prepare('UPDATE sensors SET mac = ? WHERE id = ?').run('02514d000001', e.sensor.id);
  const d = await e.get('viewer', e.base);
  expect(d.body.incident.target.simulated).toBe(true);
  expect((await e.get('viewer', '/api/incidents')).body.incidents[0].target.simulated).toBe(true);
  expect(JSON.stringify(d.body)).not.toMatch(/02514d/i);
});
