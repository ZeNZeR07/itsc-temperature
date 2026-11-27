import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import IncidentsPage from './IncidentsPage.jsx';
import IncidentDetailPage from './IncidentDetailPage.jsx';
import { Toaster, clearToasts } from '../components/Toast.jsx';
import { pickDate } from '../test-utils/pickDate.js';

let authUser;
const handlers = {};
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: authUser }) }));
vi.mock('../hooks/useSocket.js', () => ({
  useSocket: (event, fn) => {
    handlers[event] = fn;
  },
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: () => {},
}));
vi.mock('recharts', async () => (await import('../charts/chartMock.jsx')).chartMock());

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let incident;
let listBody;
let telegramOn;
let telegramReason; // why not, as /api/incidents/notify-channel says: 'rule_none' | 'no_token' | 'no_chat'
let historyPoints = []; // readings returned for the incident chart window
const ACTIVE = ['open', 'technician_requested'];
const CLOSED = ['auto_resolved', 'resolved'];

const base = {
  id: 5, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 1, state: 'open',
  opened_at: Date.UTC(2026, 10, 3, 3, 0), closed_at: null, trigger_value: 27.4, detail: {},
  target: { name: 'โต๊ะกลาง', roomId: 1, roomName: 'ห้อง 1' },
  events: [
    { id: 1, at: Date.UTC(2026, 10, 3, 3, 0), actor_user_id: null, actor_name: null, action: 'opened', note: null },
  ],
};

beforeEach(() => {
  historyPoints = [];
  clearToasts();
  calls.length = 0;
  authUser = { id: 2, role: 'staff' };
  incident = { ...base };
  telegramOn = true;
  telegramReason = null;
  listBody = { incidents: [
    { ...base, id: 5, state: 'open' },
    { ...base, id: 4, state: 'technician_requested', target: { name: 'ประตู', roomName: 'ห้อง 1' } },
    { ...base, id: 3, state: 'auto_resolved' },
    { ...base, id: 2, state: 'resolved' },
  ] };
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    if (url.startsWith('/api/incidents/notify-channel')) return res(200, { telegram: telegramOn, reason: telegramOn ? null : telegramReason ?? 'no_chat' });
    if (url.startsWith('/api/incidents?') || url === '/api/incidents') {
      // like the server: state=active | closed | <one state> narrows the list, no state = everything
      const st = new URL(url, 'http://x').searchParams.get('state');
      const keep = st === 'active' ? ACTIVE : st === 'closed' ? CLOSED : st ? [st] : null;
      return res(200, { incidents: keep ? listBody.incidents.filter((i) => keep.includes(i.state)) : listBody.incidents });
    }
    if (url === '/api/incidents/5' && method === 'GET') return res(200, { incident });
    if (url.endsWith('/request-technician')) {
      // like the server: the timeline event keeps how it was sent
      incident = { ...incident, state: 'technician_requested', events: [...incident.events, { id: 9, at: Date.UTC(2026, 10, 3, 3, 5), actor_user_id: 2, actor_name: 'ช่างเอ', action: 'technician_requested', note: null, channel: telegramOn ? 'telegram' : 'none' }] };
      return res(200, { incident, notified: { telegram: telegramOn } });
    }
    if (url.endsWith('/resolve')) {
      incident = { ...incident, state: 'resolved' };
      return res(200, { incident });
    }
    if (url.endsWith('/notes')) return res(201, { ok: true });
    if (url.startsWith('/api/readings/history')) return res(200, { bucket: 'raw', series: [{ sensorId: 1, points: historyPoints }] });
    if (url === '/api/settings/public') return res(200, { temp_min: 18, temp_max: 26 });
    if (url === '/api/rooms/7') return res(200, { room: { id: 7, name: 'ศูนย์เก่า', archived_at: 1800000000000 } });
    if (url === '/api/rooms/1') return res(200, { room: { id: 1, name: 'ห้อง 1', archived_at: null } });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

function renderDetail() {
  return render(
    <MemoryRouter initialEntries={['/incidents/5']}>
      <Routes>
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

test('list shows Thai state labels', async () => {
  render(<MemoryRouter initialEntries={['/incidents?state=all']}><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  await waitFor(() => expect(within(table).getAllByRole('row').length).toBe(5));
  for (const label of ['เปิดอยู่', 'แจ้งช่างแล้ว', 'กลับปกติเอง', 'ซ่อมแล้ว']) {
    expect(within(table).getByText(label)).toBeInTheDocument();
  }
});

test('the entity column is called ศูนย์ like everywhere else (not ห้อง)', async () => {
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  expect(within(table).getByRole('columnheader', { name: 'ศูนย์' })).toBeInTheDocument();
  expect(within(table).queryByRole('columnheader', { name: 'ห้อง' })).not.toBeInTheDocument();
});

test('incidents of a deleted centre keep its name marked "(ลบแล้ว)", in the list and on the detail page', async () => {
  const gone = { ...base.target, roomName: 'ห้องเก่า', roomArchived: true };
  listBody = { incidents: [{ ...base, id: 5, state: 'resolved', target: gone }] };
  incident = { ...base, state: 'resolved', target: gone };
  const { unmount } = render(<MemoryRouter initialEntries={['/incidents?state=all']}><IncidentsPage /></MemoryRouter>);
  expect(await screen.findByText('ห้องเก่า (ลบแล้ว)')).toBeInTheDocument();
  unmount();
  renderDetail();
  expect(await screen.findByText('ห้องเก่า (ลบแล้ว)')).toBeInTheDocument();
});

test('state filter is sent to the API', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  await screen.findByText('แจ้งช่างแล้ว');
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'open');
  await waitFor(() => expect(calls.some((c) => c.url.includes('state=open'))).toBe(true));
});

test('incident:changed reloads the list', async () => {
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  await screen.findByText('แจ้งช่างแล้ว');
  const before = calls.filter((c) => c.url.startsWith('/api/incidents')).length;
  await act(async () => handlers['incident:changed']({ id: 5, state: 'resolved' }));
  await waitFor(() => expect(calls.filter((c) => c.url.startsWith('/api/incidents')).length).toBeGreaterThan(before));
});

test('viewer sees the detail but no action buttons (Review Focus 5)', async () => {
  authUser = { id: 3, role: 'viewer' };
  renderDetail();
  expect(await screen.findByText('โต๊ะกลาง')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'แจ้งช่าง' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'ซ่อมแล้ว' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('หมายเหตุ')).not.toBeInTheDocument();
});

test('staff: แจ้งช่าง then ซ่อมแล้ว walks the states with the note', async () => {
  const user = userEvent.setup();
  renderDetail();
  await user.type(await screen.findByLabelText('หมายเหตุ'), 'โทรหาช่างแล้ว');
  await user.click(screen.getByRole('button', { name: 'แจ้งช่าง' }));
  expect(await screen.findByText('แจ้งช่างแล้ว')).toBeInTheDocument();
  expect(calls.find((c) => c.url.endsWith('/request-technician')).body).toEqual({ note: 'โทรหาช่างแล้ว' });
  expect(screen.queryByRole('button', { name: 'แจ้งช่าง' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'ซ่อมแล้ว' }));
  expect(await screen.findByText('ซ่อมแล้ว', { selector: '[data-testid="state"]' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'ซ่อมแล้ว' })).not.toBeInTheDocument();
});

test('auto_resolved incident has no action buttons even for staff', async () => {
  incident = { ...base, state: 'auto_resolved' };
  renderDetail();
  await screen.findByText('โต๊ะกลาง');
  expect(screen.queryByRole('button', { name: 'แจ้งช่าง' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'ซ่อมแล้ว' })).not.toBeInTheDocument();
});

test('list: states are coloured badges and open ones are red', async () => {
  render(<MemoryRouter initialEntries={['/incidents?state=all']}><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  await waitFor(() => expect(within(table).getAllByRole('row').length).toBe(5));
  expect(within(table).getByText('เปิดอยู่')).toHaveAttribute('data-tone', 'danger');
  expect(within(table).getByText('แจ้งช่างแล้ว')).toHaveAttribute('data-tone', 'warning');
  expect(within(table).getByText('ซ่อมแล้ว')).toHaveAttribute('data-tone', 'ok');
});

test('list: the state filter can come from the URL (dashboard link)', async () => {
  render(<MemoryRouter initialEntries={['/incidents?state=open']}><IncidentsPage /></MemoryRouter>);
  await waitFor(() => expect(calls.some((c) => c.url.includes('state=open'))).toBe(true));
  expect(screen.getByLabelText('สถานะ')).toHaveValue('open');
});

test('g2 fix: the dashboard link ?state=active is the default view - an empty list says "ทุกเรื่องปิดแล้ว", not "เปลี่ยนตัวกรอง"', async () => {
  listBody = { incidents: listBody.incidents.filter((i) => i.state === 'resolved') };
  render(<MemoryRouter initialEntries={['/incidents?state=active']}><IncidentsPage /></MemoryRouter>);
  expect(await screen.findByText('ยังไม่มีเหตุการณ์ค้าง')).toBeInTheDocument();
  expect(screen.getByText(/ทุกเรื่องปิดแล้ว ดูย้อนหลังได้ที่/)).toBeInTheDocument();
  expect(screen.queryByText(/ลองเปลี่ยนตัวกรอง/)).not.toBeInTheDocument();
});

test('list: the from filter comes from the URL (dashboard 7-day link) and is sent to the API', async () => {
  render(<MemoryRouter initialEntries={['/incidents?roomId=1&from=1800000000000']}><IncidentsPage /></MemoryRouter>);
  await waitFor(() => expect(calls.some((c) => c.url.includes('from=1800000000000') && c.url.includes('roomId=1'))).toBe(true));
  expect(await screen.findByText(/แสดงเฉพาะเหตุการณ์ตั้งแต่/)).toBeInTheDocument();
});

test('g4 a from= that is not a day start (dashboard link) fills the picker with its Bangkok day and keeps the exact start time in a note', async () => {
  // 1800000000000 = 2027-01-15 08:00 UTC = 15:00 Asia/Bangkok
  render(<MemoryRouter initialEntries={['/incidents?from=1800000000000']}><IncidentsPage /></MemoryRouter>);
  await screen.findByText(/แสดงเฉพาะเหตุการณ์ตั้งแต่ 15 ม\.ค\. 2570 15:00/);
  expect(screen.getByLabelText('ตั้งแต่วันที่')).toHaveTextContent('15 ม.ค. 2570');
  expect(screen.getByLabelText('ตั้งแต่วันที่')).not.toHaveTextContent('เลือกวันที่');
});

test('review fix: a from= that IS a Bangkok day start fills the picker and shows no extra line', async () => {
  // 2026-11-05 00:00 Asia/Bangkok
  const start = Date.UTC(2026, 10, 4, 17, 0, 0);
  render(<MemoryRouter initialEntries={[`/incidents?from=${start}`]}><IncidentsPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getByLabelText('ตั้งแต่วันที่')).toHaveTextContent('5 พ.ย. 2569'));
  expect(screen.queryByText(/แสดงเฉพาะเหตุการณ์ตั้งแต่/)).not.toBeInTheDocument();
});

test('g5 list: date filters are Thai pickers that send Asia/Bangkok day boundaries and can be cleared', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  await screen.findByRole('table');
  expect(document.querySelector('input[type="date"]')).toBeNull();
  expect(screen.getByLabelText('ตั้งแต่วันที่')).toHaveTextContent('เลือกวันที่');
  await pickDate('ตั้งแต่วันที่', '2026-11-02', user);
  await pickDate('ถึงวันที่', '2026-11-03', user);
  expect(screen.getByLabelText('ตั้งแต่วันที่')).toHaveTextContent('2 พ.ย. 2569');
  await waitFor(() => {
    const u = new URL(calls.filter((c) => c.url.includes('/api/incidents')).at(-1).url, 'http://x').searchParams;
    expect(Number(u.get('from'))).toBe(Date.parse('2026-11-02T00:00:00+07:00'));
    expect(Number(u.get('to'))).toBe(Date.parse('2026-11-03T23:59:59.999+07:00'));
  });
  calls.length = 0;
  await user.click(screen.getByLabelText('ถึงวันที่'));
  await user.click(screen.getByRole('button', { name: 'ล้าง' }));
  await waitFor(() => expect(calls.some((c) => c.url.includes('/api/incidents') && !c.url.includes('to='))).toBe(true));
  expect(screen.getByLabelText('ถึงวันที่')).toHaveTextContent('เลือกวันที่');
});

test('g5 list: an end date before the start date is explained and not sent', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  await screen.findByRole('table');
  await pickDate('ตั้งแต่วันที่', '2026-11-05', user);
  await pickDate('ถึงวันที่', '2026-11-01', user);
  expect(await screen.findByText('วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น')).toBeInTheDocument();
  expect(calls.every((c) => !c.url.includes('to=')) ).toBe(true);
});

test('list: a garbage from value is ignored', async () => {
  render(<MemoryRouter initialEntries={['/incidents?from=abc']}><IncidentsPage /></MemoryRouter>);
  await screen.findByRole('table');
  expect(calls.every((c) => !c.url.includes('from='))).toBe(true);
});

test('list: shows the trigger value with the right unit', async () => {
  listBody = { incidents: [{ ...base, id: 9, type: 'low_battery', trigger_value: 15 }] };
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  expect(await screen.findByText('15%')).toBeInTheDocument();
});

test('list: loading state before the first response', () => {
  fetch.mockImplementation(() => new Promise(() => {}));
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  expect(screen.getByText('กำลังโหลด...')).toBeInTheDocument();
  expect(screen.queryByText(/ไม่มีเหตุการณ์/)).not.toBeInTheDocument();
});

test('list: empty result explains itself', async () => {
  listBody = { incidents: [] };
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  expect(await screen.findByText('ยังไม่มีเหตุการณ์ค้าง')).toBeInTheDocument();
  expect(screen.getByText('เมื่อระบบตรวจพบความผิดปกติ เหตุการณ์จะแสดงที่นี่')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /ปิดแล้ว/ })).not.toBeInTheDocument(); // nothing closed either
});

test('list: clearing the from filter drops it from the URL and reloads without it', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/incidents?roomId=1&from=1800000000000']}><IncidentsPage /></MemoryRouter>);
  await screen.findByText(/แสดงเฉพาะเหตุการณ์ตั้งแต่/);
  calls.length = 0;
  await user.click(screen.getByRole('button', { name: 'ล้างตัวกรองช่วงเวลา' }));
  await waitFor(() => expect(calls.some((c) => c.url.includes('/api/incidents') && !c.url.includes('from='))).toBe(true));
  expect(calls.every((c) => !c.url.includes('from='))).toBe(true);
  expect(calls.some((c) => c.url.includes('roomId=1'))).toBe(true);
  expect(screen.queryByText(/แสดงเฉพาะเหตุการณ์ตั้งแต่/)).not.toBeInTheDocument();
});

test('list: a centre filter from the URL (archived centre link) is named on the page and can be cleared', async () => {
  const user = userEvent.setup();
  listBody = { incidents: [] };
  render(<MemoryRouter initialEntries={['/incidents?roomId=7']}><IncidentsPage /></MemoryRouter>);
  expect(await screen.findByText(/แสดงเฉพาะเหตุการณ์ของศูนย์ ศูนย์เก่า \(ลบแล้ว\)/)).toBeInTheDocument();
  expect(screen.getByText('ลองล้างตัวกรองศูนย์')).toBeInTheDocument();
  calls.length = 0;
  await user.click(screen.getByRole('button', { name: 'ล้างตัวกรองศูนย์' }));
  await waitFor(() => expect(calls.some((c) => c.url.startsWith('/api/incidents?') && !c.url.includes('roomId='))).toBe(true));
  expect(screen.queryByText(/แสดงเฉพาะเหตุการณ์ของศูนย์/)).not.toBeInTheDocument();
});

test('list: a live centre filter is named without the deleted mark', async () => {
  render(<MemoryRouter initialEntries={['/incidents?roomId=1']}><IncidentsPage /></MemoryRouter>);
  expect(await screen.findByText(/แสดงเฉพาะเหตุการณ์ของศูนย์ ห้อง 1/)).toBeInTheDocument();
  expect(screen.queryByText(/ลบแล้ว/)).not.toBeInTheDocument();
});

test('list: empty with only the from filter suggests clearing the time filter', async () => {
  listBody = { incidents: [] };
  render(<MemoryRouter initialEntries={['/incidents?from=1800000000000']}><IncidentsPage /></MemoryRouter>);
  expect(await screen.findByText('ลองล้างตัวกรองช่วงเวลา')).toBeInTheDocument();
  expect(screen.queryByText(/เปลี่ยนตัวกรองเป็น/)).not.toBeInTheDocument();
});

test('list: empty with a state filter still suggests ทั้งหมด', async () => {
  listBody = { incidents: [] };
  render(<MemoryRouter initialEntries={['/incidents?state=open&from=1800000000000']}><IncidentsPage /></MemoryRouter>);
  expect(await screen.findByText(/เปลี่ยนตัวกรองเป็น/)).toBeInTheDocument();
});

test('detail: battery incident value is a percentage, not °C', async () => {
  incident = { ...base, type: 'low_battery', trigger_value: 15 };
  renderDetail();
  expect(await screen.findByText('15%')).toBeInTheDocument();
  expect(screen.queryByText('15.0 °C')).not.toBeInTheDocument();
});

test('detail: state badge, next step guidance and a way back to the list', async () => {
  renderDetail();
  const state = await screen.findByTestId('state');
  expect(state).toHaveTextContent(/^เปิดอยู่$/);
  expect(state).toHaveAttribute('data-tone', 'danger');
  expect(screen.getByTestId('next-step')).toHaveTextContent('แจ้งช่าง');
  expect(screen.getByRole('link', { name: /กลับไปรายการเหตุการณ์/ })).toHaveAttribute('href', '/incidents');
});

test('detail: success toast after an action', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/incidents/5']}>
      <Routes>
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
      </Routes>
      <Toaster />
    </MemoryRouter>,
  );
  await screen.findByText('โต๊ะกลาง');
  await user.click(screen.getByRole('button', { name: 'แจ้งช่าง' }));
  expect(await screen.findByRole('status')).toHaveTextContent('บันทึกการแจ้งช่างแล้ว');
  act(() => clearToasts());
});

test('a 409 from the server is shown in Thai', async () => {
  const user = userEvent.setup();
  fetch.mockImplementationOnce(async () => res(200, { incident })); // initial GET
  renderDetail();
  await screen.findByText('โต๊ะกลาง');
  fetch.mockImplementationOnce(async () => res(200, { incident })); // the fresh read before closing (P9)
  fetch.mockImplementationOnce(async () => res(409, { error: 'invalid_transition' }));
  await user.click(screen.getByRole('button', { name: 'ซ่อมแล้ว' }));
  expect(await screen.findByText('ไม่สามารถทำรายการนี้ในสถานะปัจจุบัน')).toBeInTheDocument();
});

const NOTE = '~ = ค่าประมาณจากเซนเซอร์ใกล้เคียง (แอร์ไม่มีเซนเซอร์ของตัวเอง)';
const acIncident = {
  ...base, type: 'ac_zone_hotter', target_kind: 'ac', trigger_value: 26.04, detail: { codes: 'AC-2', confidence: 0.5 },
  target: { name: 'AC-2', roomId: 1, roomName: 'ห้อง 1' },
};

test('list: an AC incident shows its value as an estimate (~) with the explanation, never a percentage', async () => {
  listBody = { incidents: [{ ...acIncident, id: 11 }] };
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  const cell = await screen.findByText('~26.0 °C');
  expect(cell).toHaveAttribute('title', NOTE);
  expect(screen.getByText(NOTE)).toBeInTheDocument();
  expect(screen.queryByText(/\d+%/)).not.toBeInTheDocument();
});

test('list: the ~ explanation is not shown when no AC incident is listed', async () => {
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  await screen.findAllByText('27.4 °C');
  expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
});

test('detail: an AC incident shows ~value with the explanation and no ความมั่นใจ / %', async () => {
  incident = { ...acIncident };
  renderDetail();
  expect(await screen.findByText('~26.0 °C')).toBeInTheDocument();
  expect(screen.getByText(NOTE)).toBeInTheDocument();
  expect(screen.queryByText(/ความมั่นใจ/)).not.toBeInTheDocument();
  expect(screen.queryByText('50%')).not.toBeInTheDocument();
});

// ---- t6-ac-incident-graph ----
const T0 = base.opened_at;
const acGraphBody = {
  from: T0 - 2 * 3600000, to: T0 + 3600000, bucketMin: 1,
  acs: [{ acId: 2, code: 'AC-2', name: 'แอร์ 2', points: [{ ts: T0, est: 28.4, enough: true }, { ts: T0 + 600000, est: 24.1, enough: true }] }],
  sensors: [{ sensorId: 1, name: 'โต๊ะกลาง', points: [{ ts: T0, avg: 25 }] }],
};

function stubAcGraph(body = acGraphBody) {
  const prev = fetch.getMockImplementation();
  fetch.mockImplementation(async (url, init) => {
    if (url === '/api/incidents/5/ac-graph') {
      calls.push({ url, method: 'GET' });
      return res(200, body);
    }
    return prev(url, init);
  });
}

test('detail: an AC incident shows the estimated-temperature graph with markers, never a % confidence', async () => {
  incident = {
    ...acIncident, id: 5, state: 'resolved', closed_at: T0 + 3600000,
    events: [
      { id: 1, at: T0, actor_user_id: null, actor_name: null, action: 'opened', note: null },
      { id: 2, at: T0 + 600000, actor_user_id: 2, actor_name: 'ช่าง', action: 'technician_requested', note: null },
      { id: 3, at: T0 + 1800000, actor_user_id: 2, actor_name: 'ช่าง', action: 'resolved', note: null },
    ],
  };
  stubAcGraph();
  renderDetail();
  const graph = await screen.findByTestId('ac-graph');
  expect(calls.some((c) => c.url === '/api/incidents/5/ac-graph')).toBe(true);
  expect(screen.queryByText('ยังไม่มีกราฟสำหรับเป้าหมายประเภทนี้')).not.toBeInTheDocument();
  expect(within(graph).getByText(/~ ค่าประมาณ/)).toBeInTheDocument();
  expect(within(graph).getByText(/~แอร์ AC-2/)).toBeInTheDocument();
  expect(within(graph).getByText(/โต๊ะกลาง/)).toBeInTheDocument();
  expect(graph).not.toHaveTextContent(/เซนเซอร์ เซนเซอร์|เซนเซอร์ โต๊ะกลาง/); // the sensor's own name, no doubled prefix
  const markers = within(graph).getByTestId('ac-graph-markers');
  expect(markers).toHaveTextContent(/เปิดเหตุการณ์ \d\d:\d\d/);
  expect(markers).toHaveTextContent(/แจ้งช่าง \d\d:\d\d/);
  expect(markers).toHaveTextContent(/ซ่อมแล้ว \d\d:\d\d/);
  expect(graph).not.toHaveTextContent(/\d+\s?%/);
});

test('detail: an AC incident with no estimates in the window says so', async () => {
  incident = { ...acIncident, id: 5 };
  stubAcGraph({ ...acGraphBody, acs: [{ acId: 2, code: 'AC-2', name: null, points: [] }], sensors: [] });
  renderDetail();
  expect(await screen.findByText('ยังไม่มีข้อมูลค่าประมาณของแอร์ในช่วงนี้')).toBeInTheDocument();
});

test('detail: a sensor incident does not call the ac-graph endpoint', async () => {
  renderDetail();
  await screen.findByText('โต๊ะกลาง');
  expect(calls.some((c) => c.url.includes('ac-graph'))).toBe(false);
});

test('detail: an AC graph whose estimates are all withheld says "~ ข้อมูลไม่พอ" instead of drawing', async () => {
  incident = { ...acIncident, id: 5 };
  stubAcGraph({ ...acGraphBody, acs: [{ acId: 2, code: 'AC-2', name: null, points: [{ ts: T0, est: null, enough: false }] }] });
  renderDetail();
  expect(await screen.findByTestId('ac-graph-not-enough')).toHaveTextContent('~ ข้อมูลไม่พอ');
  expect(screen.queryByTestId('ac-graph')).not.toBeInTheDocument();
  expect(screen.queryByText('ยังไม่มีข้อมูลค่าประมาณของแอร์ในช่วงนี้')).not.toBeInTheDocument();
});

test('detail: withheld points leave a gap with a "~ ข้อมูลไม่พอ" note while enough points still draw', async () => {
  incident = { ...acIncident, id: 5 };
  stubAcGraph({ ...acGraphBody, acs: [{ acId: 2, code: 'AC-2', name: null, points: [{ ts: T0, est: 28.4, enough: true }, { ts: T0 + 60000, est: null, enough: false }] }] });
  renderDetail();
  const graph = await screen.findByTestId('ac-graph');
  expect(within(graph).getByTestId('ac-graph-gaps')).toHaveTextContent('~ ข้อมูลไม่พอ');
});

test('detail: an ac_zone incident draws one estimate line per AC and a กลับสู่ปกติ marker for auto_resolved', async () => {
  incident = {
    ...acIncident, id: 5, target_kind: 'ac_zone', state: 'auto_resolved', closed_at: T0 + 1800000, detail: { codes: 'AC-1–AC-2', acIds: [1, 2] },
    events: [
      { id: 1, at: T0, actor_user_id: null, actor_name: null, action: 'opened', note: null },
      { id: 2, at: T0 + 1800000, actor_user_id: null, actor_name: null, action: 'auto_resolved', note: null },
    ],
  };
  stubAcGraph({
    ...acGraphBody,
    acs: [
      { acId: 1, code: 'AC-1', name: null, points: [{ ts: T0, est: 27, enough: true }] },
      { acId: 2, code: 'AC-2', name: null, points: [{ ts: T0, est: 28, enough: true }] },
    ],
  });
  renderDetail();
  const graph = await screen.findByTestId('ac-graph');
  expect(within(graph).getByText(/~แอร์ AC-1/)).toBeInTheDocument();
  expect(within(graph).getByText(/~แอร์ AC-2/)).toBeInTheDocument();
  expect(within(graph).getByTestId('ac-graph-markers')).toHaveTextContent(/กลับสู่ปกติ \d\d:\d\d/);
});

test('detail: marker times include the day when the graph spans more than a day', async () => {
  incident = {
    ...acIncident, id: 5, state: 'resolved', closed_at: T0 + 30 * 3600000,
    events: [
      { id: 1, at: T0, actor_user_id: null, actor_name: null, action: 'opened', note: null },
      { id: 2, at: T0 + 30 * 3600000, actor_user_id: 2, actor_name: 'ช่าง', action: 'resolved', note: null },
    ],
  };
  stubAcGraph({ ...acGraphBody, to: T0 + 30 * 3600000 });
  renderDetail();
  const markers = await screen.findByTestId('ac-graph-markers');
  expect(markers).toHaveTextContent(/เปิดเหตุการณ์ \d+ \S+ \d\d:\d\d/);
  expect(markers).toHaveTextContent(/ซ่อมแล้ว \d+ \S+ \d\d:\d\d/);
});

test('detail: an active AC incident refreshes its graph every minute; a closed one does not', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    incident = { ...acIncident, id: 5 };
    stubAcGraph();
    renderDetail();
    await screen.findByTestId('ac-graph');
    const graphCalls = () => calls.filter((c) => c.url === '/api/incidents/5/ac-graph').length;
    expect(graphCalls()).toBe(1);
    await act(async () => { vi.advanceTimersByTime(60000); });
    await waitFor(() => expect(graphCalls()).toBe(2));
  } finally {
    vi.useRealTimers();
  }
});

test('detail: a closed AC incident does not poll its graph', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    incident = { ...acIncident, id: 5, state: 'resolved', closed_at: T0 + 3600000 };
    stubAcGraph();
    renderDetail();
    await screen.findByTestId('ac-graph');
    await act(async () => { vi.advanceTimersByTime(5 * 60000); });
    expect(calls.filter((c) => c.url === '/api/incidents/5/ac-graph')).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

test('detail: heading for a non-graphable AC-type target does not claim an AC graph', async () => {
  incident = { ...acIncident, id: 5, target_kind: 'gateway' };
  renderDetail();
  await screen.findByText('AC-2');
  expect(screen.queryByText(/กราฟอุณหภูมิแอร์/)).not.toBeInTheDocument();
  expect(screen.getByText('ยังไม่มีกราฟสำหรับเป้าหมายประเภทนี้')).toBeInTheDocument();
});

test('the target is a link like the sensor name elsewhere: sensor → detail page, AC → floor plan; viewers get no /admin link', async () => {
  listBody = { incidents: [
    { ...base, id: 5 },
    { ...base, id: 6, type: 'ac_zone_hotter', target_kind: 'ac', target_id: 3, target: { name: 'AC-2', roomId: 7, roomName: 'ห้อง 1' } },
    { ...base, id: 7, target: { name: 'โต๊ะเก่า (ลบแล้ว)', roomId: 1, roomName: 'ห้อง 1' } },
  ] };
  const { unmount } = render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  await waitFor(() => expect(within(table).getAllByRole('row').length).toBe(4));
  expect(within(table).getByRole('link', { name: 'โต๊ะกลาง' })).toHaveAttribute('href', '/admin/sensors/1');
  expect(within(table).getByRole('link', { name: 'AC-2' })).toHaveAttribute('href', '/floorplan?roomId=7');
  expect(within(table).queryByRole('link', { name: 'โต๊ะเก่า (ลบแล้ว)' })).not.toBeInTheDocument();
  expect(within(table).getByText('โต๊ะเก่า (ลบแล้ว)')).toBeInTheDocument();
  unmount();
  authUser = { id: 3, role: 'viewer' };
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  const t2 = await screen.findByRole('table');
  await waitFor(() => expect(within(t2).getAllByRole('row').length).toBe(4));
  expect(within(t2).queryByRole('link', { name: 'โต๊ะกลาง' })).not.toBeInTheDocument();
  expect(within(t2).getByRole('link', { name: 'AC-2' })).toBeInTheDocument();
});

test('detail page: the target is a link too', async () => {
  render(
    <MemoryRouter initialEntries={['/incidents/5']}>
      <Routes><Route path="/incidents/:id" element={<IncidentDetailPage />} /></Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByRole('link', { name: 'โต๊ะกลาง' })).toHaveAttribute('href', '/admin/sensors/1');
});

// ---- t21-flap-protection ----
const gwIncident = (over = {}) => ({
  ...base, id: 5, type: 'gateway_offline', target_kind: 'gateway', target_id: 3, state: 'open', trigger_value: 120,
  opened_at: Date.now() - 60000, detail: { topic: 'lab', offlineSince: Date.now() - 180000, flaps: 2 },
  target: { name: 'ห้องแล็บ', topic: 'lab', roomId: null, roomName: null },
  events: [
    { id: 1, at: Date.now() - 60000, actor_user_id: null, actor_name: null, action: 'opened', note: null },
    { id: 2, at: Date.now() - 50000, actor_user_id: null, actor_name: null, action: 'auto_resolved', note: null },
    { id: 3, at: Date.now() - 40000, actor_user_id: null, actor_name: null, action: 'reopened', note: null },
  ],
  ...over,
});

test('t21 detail page: an offline gateway shows how long it is offline, its topic and the flap counter — and no centre box', async () => {
  incident = gwIncident();
  renderDetail();
  // the same line as the Telegram message: "ไม่ได้รับสัญญาณมา: 3 นาที (ล่าสุด HH:MM น.)"
  expect(await screen.findByText('ไม่ได้รับสัญญาณมา')).toBeInTheDocument();
  expect(screen.getByTestId('offline-duration')).toHaveTextContent(/^3 นาที \(ล่าสุด \d\d:\d\d น\.\)$/);
  expect(screen.getByText('(lab)')).toBeInTheDocument();
  expect(screen.getByText('หลุดซ้ำ')).toBeInTheDocument();
  expect(screen.getByText('2 ครั้ง')).toBeInTheDocument();
  expect(screen.queryByText('ศูนย์')).not.toBeInTheDocument();
  expect(screen.queryByText(/ค่าที่ทำให้เกิดเหตุ|0 วินาที/)).not.toBeInTheDocument();
  expect(screen.getByText('หลุดอีกครั้ง')).toBeInTheDocument(); // timeline
});

test('t21 detail page: a sensor offline incident keeps its centre box', async () => {
  incident = gwIncident({ type: 'sensor_offline', target_kind: 'sensor', target: { name: 'โต๊ะกลาง', roomId: 1, roomName: 'ห้อง 1' }, detail: { offlineSince: Date.now() - 240000 } });
  renderDetail();
  expect(await screen.findByText('ศูนย์')).toBeInTheDocument();
  expect(screen.getByText('ไม่ได้รับข้อมูลมา')).toBeInTheDocument();
  expect(screen.getByTestId('offline-duration')).toHaveTextContent(/^4 นาที \(ค่าล่าสุด \d\d:\d\d น\.\)$/);
  expect(screen.getByTestId('check-hint')).toHaveTextContent('ถ่านเซนเซอร์ หรือเซนเซอร์อยู่ไกล gateway เกินไป');
  expect(screen.queryByTestId('gateway-impact')).not.toBeInTheDocument();
  expect(screen.queryByText('หลุดซ้ำ')).not.toBeInTheDocument();
});

test('g7 fix detail page: a gateway shows ผลกระทบ + ควรตรวจ like Telegram while it is offline, neither once it is back', async () => {
  incident = gwIncident({ target: { name: 'ห้องแล็บ', topic: 'lab', roomId: null, roomName: null, impact: { sensors: 3, rooms: ['ห้อง 1'] } } });
  const first = renderDetail();
  expect(await screen.findByTestId('gateway-impact')).toHaveTextContent('เซนเซอร์ 3 ตัวในศูนย์ ห้อง 1 จะไม่มีข้อมูลจนกว่า gateway กลับมา');
  expect(screen.getByTestId('check-hint')).toHaveTextContent('ปลั๊กไฟของ gateway และ Wi-Fi/hotspot ของเครื่อง server');
  first?.unmount?.();
});

test('g7 fix detail page: a recovered gateway says ขาดไป and has no ผลกระทบ / ควรตรวจ', async () => {
  incident = gwIncident({ state: 'auto_resolved', closed_at: Date.now(), target: { name: 'ห้องแล็บ', topic: 'lab', roomId: null, roomName: null, impact: { sensors: 3, rooms: ['ห้อง 1'] } } });
  renderDetail();
  expect(await screen.findByText('ขาดไป')).toBeInTheDocument();
  expect(screen.queryByTestId('gateway-impact')).not.toBeInTheDocument();
  expect(screen.queryByTestId('check-hint')).not.toBeInTheDocument();
});

test('t21 list: offline value in Thai minutes, flap count under it', async () => {
  listBody = { incidents: [gwIncident({ state: 'auto_resolved', closed_at: Date.now() }), { ...base, id: 4 }] };
  render(<MemoryRouter initialEntries={['/incidents?state=all']}><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  await waitFor(() => expect(within(table).getAllByRole('row').length).toBe(3));
  expect(within(table).getByText('ขาดไป')).toBeInTheDocument(); // the row is closed: the outage is over
  expect(within(table).getByText(/^3 นาที \(\d\d:\d\d–\d\d:\d\d น\.\)$/)).toBeInTheDocument();
  expect(within(table).getByText('หลุดซ้ำ 2 ครั้ง')).toBeInTheDocument();
});

test('t21 detail page: a re-opened incident says when the outage now being counted began', async () => {
  const at = new Date(2026, 10, 9, 13, 43).getTime();
  incident = gwIncident({ detail: { topic: 'lab', offlineSince: Date.now() - 180000, flaps: 1, lastReopenedAt: at } });
  renderDetail();
  expect(await screen.findByText('หลุดอีกครั้งล่าสุด')).toBeInTheDocument();
  expect(screen.getByTestId('last-reopened')).toHaveTextContent('13:43');
});

test('t21 list: a gateway card has no empty centre row on phones (hide-mobile), a sensor keeps its centre; re-opened shows the last drop', async () => {
  const at = Date.now() - 5 * 60000;
  listBody = { incidents: [gwIncident({ detail: { topic: 'lab', offlineSince: at, flaps: 1, lastReopenedAt: at } }), { ...base, id: 4 }] };
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  await waitFor(() => expect(within(table).getAllByRole('row').length).toBe(3));
  const [, gwRow, otherRow] = within(table).getAllByRole('row');
  expect(gwRow.querySelector('td[data-cell="centre"]')).toHaveClass('hide-mobile');
  expect(otherRow.querySelector('td[data-cell="centre"]')).not.toHaveClass('hide-mobile');
  expect(within(gwRow).getByText(/หลุดอีกครั้ง 5 นาทีที่แล้ว/)).toBeInTheDocument();
});

// ---- g2-gateway-incidents P10: the list starts on "ยังไม่ปิด"; the closed ones wait under a collapsed "ปิดแล้ว (N)" ----
test('P10 list: starts on "ยังไม่ปิด" - open + แจ้งช่างแล้ว rows only, closed ones are not in the page until opened', async () => {
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(3)); // header + 2
  expect(within(table).getByText('เปิดอยู่')).toBeInTheDocument();
  expect(within(table).getByText('แจ้งช่างแล้ว')).toBeInTheDocument();
  expect(within(table).queryByText('ซ่อมแล้ว')).not.toBeInTheDocument();
  expect(screen.getByLabelText('สถานะ')).toHaveValue('active');
  expect(calls.some((c) => c.url.includes('state=active'))).toBe(true);
  const toggle = await screen.findByRole('button', { name: /ปิดแล้ว \(2\)/ });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getAllByRole('table')).toHaveLength(1);
});

test('P10 list: "ปิดแล้ว (N) ▸" opens the closed incidents (กลับปกติเอง + ซ่อมแล้ว) and closes again', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  const toggle = await screen.findByRole('button', { name: /ปิดแล้ว \(2\)/ });
  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const tables = screen.getAllByRole('table');
  expect(tables).toHaveLength(2);
  expect(within(tables[1]).getByText('กลับปกติเอง')).toBeInTheDocument();
  expect(within(tables[1]).getByText('ซ่อมแล้ว')).toBeInTheDocument();
  await user.click(toggle);
  expect(screen.getAllByRole('table')).toHaveLength(1);
});

test('P10 list: nothing left open says so, and the closed ones are still one click away', async () => {
  listBody = { incidents: listBody.incidents.filter((i) => i.state === 'resolved') };
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  expect(await screen.findByText('ยังไม่มีเหตุการณ์ค้าง')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /ปิดแล้ว \(1\)/ })).toBeInTheDocument();
});

test('P10 list: "ทั้งหมด" shows everything in one table with no collapsed section; a single state does too', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  await screen.findByRole('button', { name: /ปิดแล้ว/ });
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'all');
  const table = await screen.findByRole('table');
  await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(5));
  expect(screen.queryByRole('button', { name: /ปิดแล้ว \(/ })).not.toBeInTheDocument();
  expect(calls.filter((c) => c.url.startsWith('/api/incidents?')).at(-1).url).not.toContain('state=');
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'resolved');
  await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2));
  expect(screen.queryByRole('button', { name: /ปิดแล้ว \(/ })).not.toBeInTheDocument();
});

test('P10 list: the other filters (type, centre, from) apply to the closed ones too', async () => {
  render(<MemoryRouter initialEntries={['/incidents?roomId=1&from=1800000000000&type=temp_out_of_range']}><IncidentsPage /></MemoryRouter>);
  await screen.findByRole('button', { name: /ปิดแล้ว/ });
  const closedCall = calls.find((c) => c.url.includes('state=closed'));
  expect(closedCall.url).toContain('roomId=1');
  expect(closedCall.url).toContain('from=1800000000000');
  expect(closedCall.url).toContain('type=temp_out_of_range');
});

test('P10 list: each row is a two-line card on a phone: type + target, then centre · time · state (the value column is dropped)', async () => {
  render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  expect(table).toHaveClass('incident-cards');
  const row = within(table).getAllByRole('row')[1];
  const cells = within(row).getAllByRole('cell');
  expect(cells.map((c) => c.dataset.cell)).toEqual(['type', 'target', 'centre', 'value', 'time', 'state']);
  expect(cells.find((c) => c.dataset.cell === 'value')).toHaveClass('hide-mobile');
});

// ---- g2-gateway-incidents P8: say how แจ้งช่าง was sent ----
test('P8 detail: Telegram is set up - the note before pressing is not shown; the answer says "แจ้งทาง Telegram แล้ว"', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/incidents/5']}>
      <Routes><Route path="/incidents/:id" element={<IncidentDetailPage />} /></Routes>
      <Toaster />
    </MemoryRouter>,
  );
  await screen.findByRole('button', { name: 'แจ้งช่าง' });
  await waitFor(() => expect(calls.some((c) => c.url.startsWith('/api/incidents/notify-channel'))).toBe(true));
  expect(screen.queryByTestId('telegram-missing')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'แจ้งช่าง' }));
  expect(await screen.findByRole('status')).toHaveTextContent('บันทึกการแจ้งช่างแล้ว');
  expect(await screen.findByTestId('notify-result')).toHaveTextContent('แจ้งทาง Telegram แล้ว');
  expect(screen.getByTestId('notify-result')).not.toHaveTextContent('ยังไม่ได้ส่ง');
  expect(screen.getByText('แจ้งช่าง (ส่ง Telegram แล้ว)')).toBeInTheDocument(); // the timeline says it too
  act(() => clearToasts());
});

test('P8 detail: Telegram is NOT set up - a yellow note before pressing, and the answer says to phone the technician', async () => {
  telegramOn = false;
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/incidents/5']}>
      <Routes><Route path="/incidents/:id" element={<IncidentDetailPage />} /></Routes>
      <Toaster />
    </MemoryRouter>,
  );
  const warn = await screen.findByTestId('telegram-missing');
  expect(warn).toHaveTextContent('ยังไม่ได้ใส่ Chat ID ของกลุ่ม Telegram');
  expect(warn).toHaveTextContent('โทรแจ้งช่างเอง');
  await user.click(screen.getByRole('button', { name: 'แจ้งช่าง' }));
  const result = await screen.findByTestId('notify-result');
  expect(result).toHaveTextContent('ยังไม่ได้ส่ง Telegram (ยังไม่ตั้งค่า) — โทรแจ้งช่างเอง');
  expect(result).not.toHaveTextContent('แจ้งทาง Telegram แล้ว');
  expect(screen.queryByTestId('telegram-missing')).not.toBeInTheDocument(); // it is requested now: nothing left to press
  expect(screen.getByText('แจ้งช่าง (ไม่ได้ส่ง Telegram)')).toBeInTheDocument();
  // ONE amber box: the result sits inside "ต้องทำอะไรต่อ", not in a second yellow banner above it
  expect(within(screen.getByTestId('next-step')).getByTestId('notify-result')).toBeInTheDocument();
  act(() => clearToasts());
});

test('g2 fix: after a reload (or for another staff / a viewer) the result still shows - it comes from the saved timeline event', async () => {
  incident = { ...base, state: 'technician_requested', events: [...base.events, { id: 9, at: Date.UTC(2026, 10, 3, 3, 5), actor_user_id: 2, actor_name: 'ช่างเอ', action: 'technician_requested', note: null, channel: 'none' }] };
  authUser = { id: 3, role: 'viewer' };
  renderDetail();
  const result = await screen.findByTestId('notify-result');
  expect(result).toHaveTextContent('ยังไม่ได้ส่ง Telegram (ยังไม่ตั้งค่า) — โทรแจ้งช่างเอง');
  expect(screen.getByText('แจ้งช่าง (ไม่ได้ส่ง Telegram)')).toBeInTheDocument();
});

test('g2 fix: an old แจ้งช่าง event without a recorded channel says nothing about Telegram (no guess)', async () => {
  incident = { ...base, state: 'technician_requested', events: [...base.events, { id: 9, at: Date.UTC(2026, 10, 3, 3, 5), actor_user_id: 2, actor_name: 'ช่างเอ', action: 'technician_requested', note: null, channel: null }] };
  renderDetail();
  await screen.findByTestId('next-step');
  expect(screen.queryByTestId('notify-result')).not.toBeInTheDocument();
  expect(screen.getByText('แจ้งช่าง', { selector: 'li span' })).toBeInTheDocument();
});

test('g2 fix: the yellow "ยังไม่ได้ตั้งค่า Telegram" note links an admin to /admin/telegram; staff get no link', async () => {
  telegramOn = false;
  authUser = { id: 1, role: 'admin' };
  const { unmount } = render(
    <MemoryRouter initialEntries={['/incidents/5']}>
      <Routes><Route path="/incidents/:id" element={<IncidentDetailPage />} /></Routes>
    </MemoryRouter>,
  );
  const warn = await screen.findByTestId('telegram-missing');
  expect(within(warn).getByRole('link', { name: 'ตั้งค่า Telegram' })).toHaveAttribute('href', '/admin/telegram');
  unmount();
  authUser = { id: 2, role: 'staff' };
  renderDetail();
  const warn2 = await screen.findByTestId('telegram-missing');
  expect(within(warn2).queryByRole('link')).not.toBeInTheDocument();
});

test('P8 detail: a viewer is never asked about Telegram', async () => {
  authUser = { id: 3, role: 'viewer' };
  telegramOn = false;
  renderDetail();
  await screen.findByText('โต๊ะกลาง');
  expect(screen.queryByTestId('telegram-missing')).not.toBeInTheDocument();
  expect(calls.some((c) => c.url.startsWith('/api/incidents/notify-channel'))).toBe(false);
});

// ---- g2-gateway-incidents P9: ask before closing something that is still abnormal ----
const offlineNow = { ...base, type: 'sensor_offline', trigger_value: 600, stillAbnormal: true };

test('P9 detail: ซ่อมแล้ว on a sensor that is still offline asks first (ConfirmDialog); ยกเลิก changes nothing', async () => {
  incident = offlineNow;
  const user = userEvent.setup();
  renderDetail();
  await user.click(await screen.findByRole('button', { name: 'ซ่อมแล้ว' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('เซนเซอร์ยังออฟไลน์ ปิดเหตุการณ์ไว้ก่อนไหม? ระบบจะเปิดใหม่ถ้ายังไม่ส่งข้อมูล');
  await user.click(within(dialog).getByRole('button', { name: 'ยกเลิก' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(calls.some((c) => c.url.endsWith('/resolve'))).toBe(false);
  expect(screen.getByRole('button', { name: 'ซ่อมแล้ว' })).toBeInTheDocument();
});

test('P9 detail: confirming the question closes the incident with the note', async () => {
  incident = offlineNow;
  const user = userEvent.setup();
  renderDetail();
  await user.type(await screen.findByLabelText('หมายเหตุ'), 'เปลี่ยนแบตแล้ว');
  await user.click(screen.getByRole('button', { name: 'ซ่อมแล้ว' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'ปิดเหตุการณ์ไว้ก่อน' }));
  await waitFor(() => expect(calls.find((c) => c.url.endsWith('/resolve'))?.body).toEqual({ note: 'เปลี่ยนแบตแล้ว' }));
  expect(await screen.findByText('ซ่อมแล้ว', { selector: '[data-testid="state"]' })).toBeInTheDocument();
});

test('P9 detail: the answer is checked again when the button is pressed (the sensor may have come back since the page opened)', async () => {
  incident = offlineNow;
  const user = userEvent.setup();
  renderDetail();
  await screen.findByRole('button', { name: 'ซ่อมแล้ว' });
  incident = { ...offlineNow, stillAbnormal: false }; // back online meanwhile
  await user.click(screen.getByRole('button', { name: 'ซ่อมแล้ว' }));
  await waitFor(() => expect(calls.some((c) => c.url.endsWith('/resolve'))).toBe(true));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('P9 detail: a target that is normal again closes at once, without a question', async () => {
  incident = { ...base, stillAbnormal: false };
  const user = userEvent.setup();
  renderDetail();
  await user.click(await screen.findByRole('button', { name: 'ซ่อมแล้ว' }));
  await waitFor(() => expect(calls.some((c) => c.url.endsWith('/resolve'))).toBe(true));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test.each([
  ['gateway_offline', 'gateway', 'Gateway ยังออฟไลน์ ปิดเหตุการณ์ไว้ก่อนไหม? ระบบจะเปิดใหม่ถ้ายังไม่ส่งข้อมูล'],
  ['temp_out_of_range', 'sensor', 'อุณหภูมิยังอยู่นอกเกณฑ์ ปิดเหตุการณ์ไว้ก่อนไหม? ระบบจะเปิดเหตุการณ์ใหม่ถ้ายังผิดปกติในรอบตรวจถัดไป'],
  ['low_battery', 'sensor', 'แบตเตอรี่ยังต่ำอยู่ ปิดเหตุการณ์ไว้ก่อนไหม? ระบบจะเปิดเหตุการณ์ใหม่ถ้ายังผิดปกติในรอบตรวจถัดไป'],
  ['ac_zone_hotter', 'ac', 'แอร์ยังผิดปกติอยู่ ปิดเหตุการณ์ไว้ก่อนไหม? ระบบจะเปิดเหตุการณ์ใหม่ถ้ายังผิดปกติในรอบตรวจถัดไป'],
])('P9 detail: the question names the problem for %s', async (type, kind, text) => {
  incident = { ...base, type, target_kind: kind, stillAbnormal: true, detail: {} };
  const user = userEvent.setup();
  renderDetail();
  await user.click(await screen.findByRole('button', { name: 'ซ่อมแล้ว' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent(text);
});

// These two show a bare "HH:MM" only when the start is on the same day as now: pin the clock to midday so they
// do not fail when run shortly after midnight (Bangkok) — only Date is faked, timers stay real for findBy*.
const atMidday = async (fn) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-21T12:00:00+07:00'));
  try { await fn(); } finally { vi.useRealTimers(); }
};

test('g4 detail page: a never-reported sensor incident says "ยังไม่เคยส่งข้อมูลมาแล้ว N นาที"', () => atMidday(async () => {
  incident = gwIncident({ type: 'sensor_offline', target_kind: 'sensor', target: { name: 'โต๊ะใหม่', roomId: 1, roomName: 'ห้อง 1' }, detail: { offlineSince: Date.now() - 65 * 60000, neverReported: true } });
  renderDetail();
  // same line as Telegram: "ยังไม่เคยส่งข้อมูลมา: 1 ชม. 5 นาที (นับจาก HH:MM น.)"
  expect(await screen.findByTestId('offline-duration')).toHaveTextContent(/^1 ชม\. 5 นาที \(นับจาก \d\d:\d\d น\.\)$/);
  expect(screen.getByText('ยังไม่เคยส่งข้อมูลมา')).toBeInTheDocument();
  expect(screen.queryByText(/ออฟไลน์/)).not.toBeInTheDocument(); // never "ออฟไลน์" for a sensor that never reported
}));

test('g4 list: a closed never-reported incident reads "ยังไม่เคยส่งข้อมูลนาน …"', () => atMidday(async () => {
  listBody = { incidents: [gwIncident({ type: 'sensor_offline', target_kind: 'sensor', state: 'auto_resolved', closed_at: Date.now(), target: { name: 'โต๊ะใหม่', roomId: 1, roomName: 'ห้อง 1' }, detail: { offlineSince: Date.now() - 70 * 60000, neverReported: true } }), { ...base, id: 4 }] };
  render(<MemoryRouter initialEntries={['/incidents?state=all']}><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  expect(await within(table).findByText('ใช้เวลา')).toBeInTheDocument();
  expect(within(table).getByText(/^1 ชม\. 10 นาที \(\d\d:\d\d–\d\d:\d\d น\.\)$/)).toBeInTheDocument();
}));

const neverIncident = (over = {}) => gwIncident({ type: 'sensor_offline', target_kind: 'sensor', target: { name: 'โต๊ะใหม่', roomId: 1, roomName: 'ห้อง 1' }, detail: { offlineSince: Date.now() - 65 * 60000, neverReported: true }, ...over });

test('g4b detail: a never-reported sensor incident is titled "เซนเซอร์ยังไม่เคยส่งข้อมูล" and has no empty chart card', async () => {
  incident = neverIncident();
  renderDetail();
  expect(await screen.findByRole('heading', { level: 1, name: 'เซนเซอร์ยังไม่เคยส่งข้อมูล' })).toBeInTheDocument();
  expect(screen.queryByText('เซนเซอร์ไม่ส่งข้อมูล')).not.toBeInTheDocument();
  // the chart card shows "loading" until the history answer arrives: wait for it, then the card must be gone
  await waitFor(() => expect(calls.some((c) => c.url.startsWith('/api/readings/history'))).toBe(true));
  await waitFor(() => expect(screen.queryByText('กราฟ 2 ชั่วโมงรอบเวลาเปิดเหตุการณ์')).not.toBeInTheDocument());
  expect(screen.queryByText('ยังไม่มีข้อมูลอุณหภูมิในช่วงนี้')).not.toBeInTheDocument();
});

test('g4b-fix detail: a closed never-reported incident whose window has readings (it started reporting) keeps its chart', async () => {
  historyPoints = [{ ts: Date.now() - 1000, avg: 24.1 }];
  incident = neverIncident({ state: 'auto_resolved', closed_at: Date.now() });
  renderDetail();
  expect(await screen.findByText('กราฟ 2 ชั่วโมงรอบเวลาเปิดเหตุการณ์')).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 1, name: 'เซนเซอร์ยังไม่เคยส่งข้อมูล' })).toBeInTheDocument();
});

test('g4b-fix detail: an open never-reported incident with no readings in the window has no chart card at all', async () => {
  historyPoints = [];
  incident = neverIncident();
  renderDetail();
  await screen.findByRole('heading', { level: 1, name: 'เซนเซอร์ยังไม่เคยส่งข้อมูล' });
  await waitFor(() => expect(calls.some((c) => c.url.startsWith('/api/readings/history'))).toBe(true));
  await waitFor(() => expect(screen.queryByText('กราฟ 2 ชั่วโมงรอบเวลาเปิดเหตุการณ์')).not.toBeInTheDocument());
});

test('g4b detail: a sensor that has reported keeps the old title and its chart', async () => {
  incident = neverIncident({ detail: { offlineSince: Date.now() - 65 * 60000 } });
  renderDetail();
  expect(await screen.findByRole('heading', { level: 1, name: 'เซนเซอร์ไม่ส่งข้อมูล' })).toBeInTheDocument();
  expect(screen.getByText('กราฟ 2 ชั่วโมงรอบเวลาเปิดเหตุการณ์')).toBeInTheDocument();
});

test('g4b list: the row of a never-reported sensor incident has the never-reported title', async () => {
  listBody = { incidents: [neverIncident(), { ...base, id: 4 }] };
  render(<MemoryRouter initialEntries={['/incidents?state=all']}><IncidentsPage /></MemoryRouter>);
  const table = await screen.findByRole('table');
  expect(await within(table).findByRole('link', { name: 'เซนเซอร์ยังไม่เคยส่งข้อมูล' })).toBeInTheDocument();
});

test('g7: a recovered temperature incident shows the opening value with the limits, the value it came back with, how long it was over and the peak (same wording as Telegram)', async () => {
  incident = {
    ...base, state: 'auto_resolved', opened_at: Date.UTC(2026, 10, 3, 5, 33), closed_at: Date.UTC(2026, 10, 3, 5, 56), trigger_value: 26.1,
    detail: { clearValue: 25.8, direction: 'high' }, peak: { max: 26.4, min: 25.8 },
  };
  renderDetail();
  expect(await screen.findByText('อุณหภูมิตอนกลับเข้าเกณฑ์')).toBeInTheDocument();
  expect(screen.getByTestId('clear-value')).toHaveTextContent('25.8 °C');
  expect(screen.getByText('เกินเกณฑ์นาน')).toBeInTheDocument();
  expect(screen.getByTestId('over-range')).toHaveTextContent('23 นาที (12:33–12:56 น.) · สูงสุด 26.4 °C');
  expect(screen.getByText('อุณหภูมิที่ทำให้เกิดเหตุ')).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 1, name: 'อุณหภูมิเกินเกณฑ์' })).toBeInTheDocument();
});

test('g7: a low-temperature incident is titled "อุณหภูมิต่ำกว่าเกณฑ์" and says "ต่ำสุด"', async () => {
  incident = {
    ...base, state: 'auto_resolved', opened_at: Date.UTC(2026, 10, 3, 5, 33), closed_at: Date.UTC(2026, 10, 3, 5, 56), trigger_value: 17.4,
    detail: { clearValue: 18.2, direction: 'low' }, peak: { max: 18.2, min: 16.9 },
  };
  renderDetail();
  expect(await screen.findByRole('heading', { level: 1, name: 'อุณหภูมิต่ำกว่าเกณฑ์' })).toBeInTheDocument();
  expect(screen.getByText('ต่ำกว่าเกณฑ์นาน')).toBeInTheDocument();
  expect(screen.getByTestId('over-range')).toHaveTextContent('· ต่ำสุด 16.9 °C');
});

test('g7: a human-closed incident has no "เกินเกณฑ์นาน" (the close time is not when it came back)', async () => {
  incident = { ...base, state: 'resolved', closed_at: Date.UTC(2026, 10, 3, 9, 0), trigger_value: 26.1, detail: { direction: 'high' }, peak: { max: 27, min: 26 } };
  renderDetail();
  await screen.findByText('อุณหภูมิที่ทำให้เกิดเหตุ');
  expect(screen.queryByTestId('over-range')).not.toBeInTheDocument();
});

test('g1 part 4: no clear value (still open, or closed before it was recorded) = no "อุณหภูมิตอนกลับเข้าเกณฑ์" box', async () => {
  incident = { ...base, state: 'auto_resolved', closed_at: Date.UTC(2026, 10, 3, 3, 30), trigger_value: 26.1, detail: {} };
  renderDetail();
  expect(await screen.findByText('อุณหภูมิที่ทำให้เกิดเหตุ')).toBeInTheDocument();
  expect(screen.queryByText('อุณหภูมิตอนกลับเข้าเกณฑ์')).not.toBeInTheDocument();
});

test('g7 fix: the yellow note names the one real reason (bot not set / rule says ไม่ส่ง / no group)', async () => {
  for (const [reason, text, not] of [
    ['rule_none', 'กฎของเหตุการณ์นี้ตั้งเป็น “ไม่ส่ง Telegram”', 'ยังไม่ได้ตั้งค่า'],
    ['no_token', 'ยังไม่ได้ตั้งค่าบอท Telegram', 'ไม่ส่ง Telegram'],
    ['no_chat', 'ยังไม่ได้ใส่ Chat ID ของกลุ่ม Telegram', 'ไม่ส่ง Telegram'],
  ]) {
    telegramOn = false;
    telegramReason = reason;
    const view = render(<MemoryRouter initialEntries={['/incidents/5']}><Routes><Route path="/incidents/:id" element={<IncidentDetailPage />} /></Routes></MemoryRouter>);
    const warn = await screen.findByTestId('telegram-missing');
    expect(warn).toHaveTextContent(text);
    expect(warn).not.toHaveTextContent(not); // one reason, not "A (or B)"
    view.unmount();
  }
});

test('g9 detail: the sensor chart has the zoom controls, the allowed-range band and the "เปิดเหตุการณ์" line', async () => {
  historyPoints = Array.from({ length: 30 }, (_, i) => ({ ts: incident.opened_at - 15 * 60000 + i * 60000, avg: 24 }));
  renderDetail();
  const chart = await screen.findByTestId('zoomable-chart');
  expect(within(chart).getByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeInTheDocument();
  expect(within(chart).getByLabelText('เริ่มต้นช่วงที่ดู')).toBeInTheDocument();
  await waitFor(() => expect(within(chart).getByRole('list', { name: 'คำอธิบายกราฟ' })).toHaveTextContent('ช่วงที่ยอมรับได้ 18.0–26.0 °C'));
  expect(within(chart).getAllByTestId('ref-line').some((l) => l.dataset.x === String(incident.opened_at))).toBe(true);
});

test('g9 detail: the aircon graph is zoomable too and its tooltip keeps the "~" rule (never a %)', async () => {
  incident = { ...acIncident, id: 5, events: [{ id: 1, at: T0, actor_user_id: null, actor_name: null, action: 'opened', note: null }] };
  stubAcGraph();
  renderDetail();
  const graph = await screen.findByTestId('ac-graph');
  expect(within(graph).getByTestId('zoomable-chart')).toBeInTheDocument();
  const tip = within(graph).getByTestId('tooltip').dataset;
  expect(tip.sample).toBe('24.0 °C,x'); // a measured sensor line: plain value
  expect(tip.sampleEst).toBe('~24.0 °C,~แอร์ AC-1'); // an AC line: always with the "~"
  expect(tip.sampleNullEst).toBe('~ ข้อมูลไม่พอ,~แอร์ AC-1');
  expect(within(graph).getAllByTestId('line').some((l) => l.dataset.name.startsWith('~แอร์'))).toBe(true);
  expect(graph).not.toHaveTextContent(/\d+\s?%/);
});
