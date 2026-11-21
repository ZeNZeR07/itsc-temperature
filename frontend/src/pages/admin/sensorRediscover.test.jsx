import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SensorsPage from './SensorsPage.jsx';
import CentrePage from './CentrePage.jsx';
import { historySummary } from '../../components/WipeHistoryOption.jsx';

// t22: sensors in the order they were added; a deleted sensor that is heard again looks like a first discovery;
// "ล้างประวัติเดิมของเซนเซอร์นี้" is offered only when the sensor already has history.
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role: 'admin' } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let overrides;
const ROOM = { id: 1, name: 'Co-Working', width_m: 20, depth_m: 6, height_m: 3, hours: [] };
const sensor = (id, name, added_at, extra = {}) => ({
  id, mac: `a4c138000${String(id).padStart(3, '0')}`, name, room_id: 1, state: 'active', x_m: 1, y_m: 1, offset_c: 0, calibrated_at: null,
  registered: 1, added_at, ...extra,
});
// ids are NOT in the order they were added: #2 was deleted and added again later
const A = sensor(1, 'เอ', 100);
const B = sensor(3, 'บี', 200);
const A_AGAIN = sensor(2, 'ทดลอง 1', 300);
const FOUND = sensor(5, 'MI_A4C138000005', 50, { room_id: null, state: 'unassigned', registered: 0, x_m: null, y_m: null });
const HISTORY = { exists: true, sensorId: 5, deleted: false, hasHistory: true, rawRows: 1200, minuteRows: 340, gateways: 1, calibrations: 1, from: Date.UTC(2026, 10, 3, 3, 0), to: Date.UTC(2026, 10, 9, 6, 18) };

beforeEach(() => {
  calls.length = 0;
  overrides = {};
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    // the API sends them sorted by id on purpose: the pages must show the added order themselves
    if (key === 'GET /api/sensors') return res(200, { sensors: [A, A_AGAIN, B, FOUND] });
    if (key === 'GET /api/sensors?roomId=1') return res(200, { sensors: [A, A_AGAIN, B] });
    if (key === 'GET /api/sensors?state=unassigned') return res(200, { sensors: [FOUND] });
    if (key === 'GET /api/sensors?state=disabled') return res(200, { sensors: [] });
    if (key === 'GET /api/rooms') return res(200, { rooms: [ROOM] });
    if (key === 'GET /api/rooms/1') return res(200, { room: ROOM });
    if (key === 'GET /api/rooms/1/ac-units') return res(200, { acUnits: [] });
    if (key === 'GET /api/readings/latest') return res(200, { sensors: [] });
    if (url.startsWith('/api/sensors/history-info')) return res(200, { exists: false, hasHistory: false });
    if (method === 'PATCH') return res(200, { sensor: { ...FOUND, ...body, registered: 1 } });
    if (key === 'POST /api/sensors') return res(409, { error: 'mac_taken', sensorId: 5, state: 'unassigned' });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const names = (table) => within(table).getAllByTestId(/^sensor-row-/).map((tr) => tr.querySelector('td a').textContent);

test('/admin/sensors lists sensors in the order they were added (a re-added one is last), not by id', async () => {
  render(<MemoryRouter initialEntries={['/admin/sensors']}><Routes><Route path="/admin/sensors" element={<SensorsPage />} /></Routes></MemoryRouter>);
  const heading = await screen.findByRole('heading', { name: /เซนเซอร์ทั้งหมด/ });
  expect(names(heading.closest('section'))).toEqual(['เอ', 'บี', 'ทดลอง 1']);
});

test('centre page lists its sensors in the added order too', async () => {
  render(<MemoryRouter initialEntries={['/admin/rooms/1']}><Routes><Route path="/admin/rooms/:id" element={<CentrePage />} /></Routes></MemoryRouter>);
  const heading = await screen.findByRole('heading', { name: 'เซนเซอร์ของศูนย์', level: 2 });
  await waitFor(() => expect(names(heading.closest('section'))).toEqual(['เอ', 'บี', 'ทดลอง 1']));
});

test('add form (typed MAC): the wipe checkbox appears only when the MAC has old history, is off by default, and is sent when ticked', async () => {
  const user = userEvent.setup();
  overrides['GET /api/sensors/history-info?mac=a4c138000005'] = res(200, HISTORY);
  render(<MemoryRouter initialEntries={['/admin/sensors']}><Routes><Route path="/admin/sensors" element={<SensorsPage />} /></Routes></MemoryRouter>);
  const form = await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' });
  expect(within(form).queryByLabelText(/ล้างประวัติเดิมของเซนเซอร์นี้/)).not.toBeInTheDocument();
  await user.type(within(form).getByLabelText('MAC'), 'a4:c1:38:00:00:05');
  const box = await within(form).findByLabelText(/ล้างประวัติเดิมของเซนเซอร์นี้/);
  expect(box).not.toBeChecked();
  expect(within(form).getByText(/ค่าดิบ 1,200 แถว · รายนาที 340 นาที · สอบเทียบ 1 รอบ/)).toBeInTheDocument();
  expect(within(form).getByText(/→/)).toBeInTheDocument();
  await user.click(box);
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'ประตู');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  // the gateway already heard this MAC (409 unassigned) -> adopted via PATCH, with the wipe flag
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'ประตู', wipeHistory: true }));
  expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ mac: 'a4c138000005', wipeHistory: true });
});

test('add form: a brand-new MAC has no history, so no checkbox and no wipeHistory in the request', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/admin/sensors']}><Routes><Route path="/admin/sensors" element={<SensorsPage />} /></Routes></MemoryRouter>);
  const form = await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await user.type(within(form).getByLabelText('MAC'), 'a4:c1:38:00:00:99');
  await waitFor(() => expect(calls.some((c) => c.url === '/api/sensors/history-info?mac=a4c138000099')).toBe(true));
  expect(within(form).queryByLabelText(/ล้างประวัติเดิม/)).not.toBeInTheDocument();
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'ใหม่');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'ใหม่', mac: 'a4c138000099', roomId: null }));
});

test('a rediscovered sensor is listed under พบเซนเซอร์ใหม่ exactly like a first discovery (MAC link, no special badge)', async () => {
  render(<MemoryRouter initialEntries={['/admin/sensors']}><Routes><Route path="/admin/sensors" element={<SensorsPage />} /></Routes></MemoryRouter>);
  const found = await screen.findByRole('region', { name: 'พบเซนเซอร์ใหม่' });
  expect(within(found).getByText('a4:c1:38:00:00:05')).toBeInTheDocument();
  expect(within(found).getByRole('button', { name: 'เพิ่มเข้าระบบ a4:c1:38:00:00:05' })).toBeInTheDocument();
  expect(found.textContent).not.toMatch(/กลับมา|เคยลบ|เดิม(?!ไป)/);
});

test('centre page add flow: wipe checkbox from the sensor id, off by default; ticked -> PATCH carries wipeHistory', async () => {
  const user = userEvent.setup();
  overrides['GET /api/sensors/history-info?id=5'] = res(200, HISTORY);
  render(<MemoryRouter initialEntries={['/admin/rooms/1']}><Routes><Route path="/admin/rooms/:id" element={<CentrePage />} /></Routes></MemoryRouter>);
  const sec = (await screen.findByRole('heading', { name: 'พบเซนเซอร์ใหม่', level: 2 })).closest('section');
  await user.click(await within(sec).findByRole('button', { name: 'เพิ่มเข้าศูนย์นี้ a4:c1:38:00:00:05' }));
  const box = await within(sec).findByLabelText(/ล้างประวัติเดิมของเซนเซอร์นี้/);
  expect(box).not.toBeChecked();
  await user.click(box);
  await user.clear(within(sec).getByLabelText('ชื่อเซนเซอร์'));
  await user.type(within(sec).getByLabelText('ชื่อเซนเซอร์'), 'ประตู');
  await user.click(within(sec).getByRole('button', { name: 'เพิ่มเข้าCo-Working' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
    url: '/api/sensors/5', body: { name: 'ประตู', roomId: 1, state: 'active', wipeHistory: true },
  }));
});

test('centre page add flow: without the tick (or without history) no wipeHistory is sent', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/admin/rooms/1']}><Routes><Route path="/admin/rooms/:id" element={<CentrePage />} /></Routes></MemoryRouter>);
  const sec = (await screen.findByRole('heading', { name: 'พบเซนเซอร์ใหม่', level: 2 })).closest('section');
  await user.click(await within(sec).findByRole('button', { name: 'เพิ่มเข้าศูนย์นี้ a4:c1:38:00:00:05' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/sensors/history-info?id=5')).toBe(true));
  expect(within(sec).queryByLabelText(/ล้างประวัติเดิม/)).not.toBeInTheDocument();
  await user.click(within(sec).getByRole('button', { name: 'เพิ่มเข้าCo-Working' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'MI_A4C138000005', roomId: 1, state: 'active' }));
});

test('"เพิ่มเข้าระบบ" on a discovered sensor pre-fills the name with its label, like the centre page', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/admin/sensors']}><Routes><Route path="/admin/sensors" element={<SensorsPage />} /></Routes></MemoryRouter>);
  const found = await screen.findByRole('region', { name: 'พบเซนเซอร์ใหม่' });
  await user.click(within(found).getByRole('button', { name: 'เพิ่มเข้าระบบ a4:c1:38:00:00:05' }));
  const form = screen.getByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await waitFor(() => expect(within(form).getByLabelText('ชื่อเซนเซอร์')).toHaveValue('MI_A4C138000005'));
  expect(within(form).getByLabelText('MAC')).toHaveValue('a4:c1:38:00:00:05');
});

test('wipe note: the same day is written once and the minute count is always shown', () => {
  const same = historySummary({ from: Date.UTC(2026, 10, 9, 7, 32), to: Date.UTC(2026, 10, 9, 7, 32), rawRows: 3, minuteRows: 0, calibrations: 0 });
  expect(same).toBe('9 พ.ย. 2569 14:32 → 14:32 · ค่าดิบ 3 แถว · รายนาที 0 นาที');
  const days = historySummary({ from: Date.UTC(2026, 10, 3, 3, 0), to: Date.UTC(2026, 10, 9, 6, 18), rawRows: 1200, minuteRows: 340, calibrations: 1 });
  expect(days).toBe('3 พ.ย. 2569 10:00 → 9 พ.ย. 2569 13:18 · ค่าดิบ 1,200 แถว · รายนาที 340 นาที · สอบเทียบ 1 รอบ');
});

test('the pre-filled label does not warn "ชื่อซ้ำ" about the sensor itself (or other not-yet-added ones); a real duplicate still warns', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/admin/sensors']}><Routes><Route path="/admin/sensors" element={<SensorsPage />} /></Routes></MemoryRouter>);
  const found = await screen.findByRole('region', { name: 'พบเซนเซอร์ใหม่' });
  await user.click(within(found).getByRole('button', { name: 'เพิ่มเข้าระบบ a4:c1:38:00:00:05' }));
  const form = screen.getByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await waitFor(() => expect(within(form).getByLabelText('ชื่อเซนเซอร์')).toHaveValue('MI_A4C138000005'));
  expect(within(form).queryByText(/มีเซนเซอร์ชื่อนี้ในศูนย์เดียวกันแล้ว/)).toBeNull();
  // a name that an added sensor in the chosen centre already has still warns
  await user.clear(within(form).getByLabelText('ชื่อเซนเซอร์'));
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'บี');
  await user.selectOptions(within(form).getByLabelText('ศูนย์'), '1');
  expect(within(form).getByText(/มีเซนเซอร์ชื่อนี้ในศูนย์เดียวกันแล้ว/)).toBeTruthy();
});
