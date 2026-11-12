import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import RoomsPage from './RoomsPage.jsx';
import CentrePage from './CentrePage.jsx';
import { Toaster } from '../../components/Toast.jsx';
import { btnSecondary } from '../../components/buttons.js';

// these pages are the admin view; read-only staff behaviour is covered in readOnly.test.jsx
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role: 'admin' } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let overrides;
const MON_FRI = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' }));
const ROOM = { id: 1, name: 'ITSC Corner Co-Working', site: 'TLIC ชั้น 1', width_m: 23.88, depth_m: 6.31, height_m: 3.2, hours: MON_FRI };
const NEW = { id: 1, mac: 'a4c1384167e1', name: 'MI_A4C1384167E1', room_id: null, state: 'unassigned', x_m: null, y_m: null, offset_c: 0 };
// disabled and not in any centre (e.g. a neighbour's sensor the gateway hears)
const IGNORED = { id: 7, mac: 'a4c138000007', name: 'MI_A4C138000007', room_id: null, state: 'disabled', x_m: null, y_m: null, offset_c: 0 };
const MINE = [
  { id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3, offset_c: 0 },
  { id: 3, mac: 'a4c138000003', name: 'มุมห้อง', room_id: 1, state: 'disabled', x_m: 18, y_m: 3, offset_c: 0 },
  { id: 4, mac: 'a4c138000004', name: 'ใหม่ในศูนย์', room_id: 1, state: 'active', x_m: null, y_m: null, offset_c: 0 },
];

beforeEach(() => {
  calls.length = 0;
  overrides = {};
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    if (key === 'GET /api/rooms') return res(200, { rooms: [ROOM] });
    if (key === 'GET /api/rooms/1') return res(200, { room: ROOM });
    if (key === 'GET /api/rooms/9') return res(404, { error: 'not_found' });
    if (key === 'GET /api/sensors') return res(200, { sensors: [NEW, ...MINE] });
    if (key === 'GET /api/sensors?roomId=1') return res(200, { sensors: MINE });
    if (key === 'GET /api/sensors?state=unassigned') return res(200, { sensors: [NEW] });
    if (key === 'GET /api/sensors?state=disabled') return res(200, { sensors: [IGNORED, MINE[1]] });
    if (key === 'GET /api/readings/latest') {
      return res(200, { sensors: [
        { sensorId: 1, temp: 24.7, ts: Date.now(), online: true, battery: 90, rssi: -85 },
        { sensorId: 2, temp: 25.1, ts: Date.now(), online: true, battery: 15, rssi: -75 },
        { sensorId: 4, temp: null, ts: null, online: false, battery: null },
      ] });
    }
    if (key === 'GET /api/rooms/1/ac-units') return res(200, { acUnits: [{ id: 1, room_id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 2.985, y_m: 3.155, active: 1 }] });
    if (key === 'PUT /api/rooms/1/hours') return res(200, { room: { ...ROOM, hours: body.hours } });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/rooms" element={<RoomsPage />} />
        <Route path="/admin/rooms/:id" element={<CentrePage />} />
        <Route path="*" element={<Where />} />
      </Routes>
      <Toaster />
    </MemoryRouter>,
  );
}

const section = async (name) => (await screen.findByRole('heading', { name, level: 2 })).closest('section');
const patches = () => calls.filter((c) => c.method === 'PATCH');

// ---- centre list (/admin/rooms) -------------------------------------------------------------

test('centre list shows each centre with size, weekly hours and sensor counts, linking to its settings', async () => {
  renderAt('/admin/rooms');
  expect(await screen.findByRole('heading', { name: 'ตั้งค่าศูนย์', level: 1 })).toBeInTheDocument();
  const card = (await screen.findByRole('heading', { name: 'ITSC Corner Co-Working' })).closest('li');
  expect(card).toHaveTextContent('TLIC ชั้น 1 · 23.88 × 6.31 × 3.2 ม.');
  expect(card).toHaveTextContent('จ.–ศ. 08:00–20:00 · ส.–อา. ปิด');
  expect(card).toHaveTextContent('ใช้งาน 2 ตัว · ปิดใช้ชั่วคราว 1 ตัว');
  expect(within(card).getByRole('link', { name: 'ตั้งค่า ITSC Corner Co-Working' })).toHaveAttribute('href', '/admin/rooms/1');
  expect(screen.getByText(/มีเซนเซอร์ใหม่ 1 ตัวที่ยังไม่ผูกกับศูนย์ใด/)).toBeInTheDocument();
});

test('review fix: while the add form is open there is ONE way to close it ("ยกเลิก") — the header button is hidden', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms');
  await user.click(await screen.findByRole('button', { name: 'เพิ่มศูนย์ใหม่' }));
  expect(screen.queryByRole('button', { name: 'ปิดฟอร์ม' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'เพิ่มศูนย์ใหม่' })).not.toBeInTheDocument();
  await user.click(within(screen.getByRole('form', { name: 'เพิ่มศูนย์ใหม่' })).getByRole('button', { name: 'ยกเลิก' }));
  expect(screen.getByRole('button', { name: 'เพิ่มศูนย์ใหม่' })).toBeInTheDocument();
});

test('g5 P27 (superseded): while the add form is open the submit is the primary one', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms');
  const open = await screen.findByRole('button', { name: 'เพิ่มศูนย์ใหม่' });
  expect(open.className).toMatch(/bg-sky-600/);
  await user.click(open);
  const submit = within(screen.getByRole('form', { name: 'เพิ่มศูนย์ใหม่' })).getByRole('button', { name: 'เพิ่มศูนย์' });
  expect(submit.className).toMatch(/bg-sky-600/);
});

test('adding a centre sends name, size and the weekly hours, then opens the new centre', async () => {
  const user = userEvent.setup();
  overrides['POST /api/rooms'] = res(201, { room: { ...ROOM, id: 2, name: 'ห้องประชุม' } });
  overrides['GET /api/rooms/2'] = res(200, { room: { ...ROOM, id: 2, name: 'ห้องประชุม' } });
  renderAt('/admin/rooms');
  await user.click(await screen.findByRole('button', { name: 'เพิ่มศูนย์ใหม่' }));
  const form = screen.getByRole('form', { name: 'เพิ่มศูนย์ใหม่' });
  await user.type(within(form).getByLabelText('ชื่อศูนย์'), 'ห้องประชุม');
  await user.type(within(form).getByLabelText('กว้าง (ม.)'), '5');
  await user.type(within(form).getByLabelText('ลึก (ม.)'), '4');
  await user.click(within(form).getByRole('switch', { name: 'เปิดทำการวันเสาร์' }));
  await user.click(within(form).getByRole('button', { name: 'เพิ่มศูนย์' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeTruthy());
  expect(calls.find((c) => c.method === 'POST')).toMatchObject({
    url: '/api/rooms',
    body: { name: 'ห้องประชุม', site: null, width_m: 5, depth_m: 4, height_m: 3, hours: [...MON_FRI, { weekday: 6, open_time: '08:00', close_time: '20:00' }] },
  });
  expect(await screen.findByText('เพิ่มศูนย์ “ห้องประชุม” แล้ว')).toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'ห้องประชุม', level: 1 })).toBeInTheDocument();
});

test('new centre form validates name, size and hours in Thai before sending', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms');
  await user.click(await screen.findByRole('button', { name: 'เพิ่มศูนย์ใหม่' }));
  const form = screen.getByRole('form', { name: 'เพิ่มศูนย์ใหม่' });
  fireEvent.change(within(form).getByLabelText('เวลาปิดวันจันทร์'), { target: { value: '07:00' } });
  await user.click(within(form).getByRole('button', { name: 'เพิ่มศูนย์' }));
  expect(within(form).getByLabelText('ชื่อศูนย์')).toHaveAccessibleDescription('กรุณากรอกชื่อศูนย์');
  expect(within(form).getByLabelText('กว้าง (ม.)')).toHaveAccessibleDescription(/ใส่ตัวเลขมากกว่า 0/);
  expect(within(form).getByLabelText('เวลาปิดวันจันทร์')).toHaveAccessibleDescription('เวลาปิดต้องหลังเวลาเปิด');
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});

// ---- one centre (/admin/rooms/:id) ----------------------------------------------------------

test('centre page has the four sections and a link back to the list', async () => {
  renderAt('/admin/rooms/1');
  expect(await screen.findByRole('heading', { name: 'ITSC Corner Co-Working', level: 1 })).toBeInTheDocument();
  for (const name of ['ข้อมูลศูนย์', 'แอร์', 'เซนเซอร์ของศูนย์', 'พบเซนเซอร์ใหม่']) {
    expect(await section(name)).toBeInTheDocument();
  }
  expect(screen.getByRole('link', { name: '← ศูนย์ทั้งหมด' })).toHaveAttribute('href', '/admin/rooms');
  expect(screen.getByRole('link', { name: 'แก้ไขผัง' })).toHaveAttribute('href', '/floorplan?roomId=1');
  // page-level secondary action: same style as รีเฟรช on Gateway / สถานะระบบ
  expect(screen.getByRole('link', { name: 'แก้ไขผัง' })).toHaveClass(...btnSecondary.split(' '));
  expect(calls.some((c) => c.url === '/api/sensors?roomId=1')).toBe(true);
  expect(calls.some((c) => c.url === '/api/sensors?state=unassigned')).toBe(true);
});

test('unknown centre shows a Thai not-found message', async () => {
  renderAt('/admin/rooms/9');
  expect(await screen.findByText('ไม่พบศูนย์นี้ อาจถูกลบหรือพิมพ์ที่อยู่ผิด')).toBeInTheDocument();
});

test('ข้อมูลศูนย์ saves name, site and size with PATCH (no legacy hour fields)', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const form = await screen.findByRole('form', { name: 'ข้อมูลทั่วไปของศูนย์' });
  expect(within(form).getByLabelText('ชื่อศูนย์')).toHaveValue('ITSC Corner Co-Working');
  await user.clear(within(form).getByLabelText('สถานที่'));
  await user.type(within(form).getByLabelText('สถานที่'), 'TLIC ชั้น 2');
  await user.click(within(form).getByRole('button', { name: 'บันทึกข้อมูลศูนย์' }));
  await waitFor(() => expect(patches()).toHaveLength(1));
  expect(patches()[0]).toEqual({
    url: '/api/rooms/1', method: 'PATCH',
    body: { name: 'ITSC Corner Co-Working', site: 'TLIC ชั้น 2', width_m: 23.88, depth_m: 6.31, height_m: 3.2 },
  });
  expect(await screen.findByText('บันทึกข้อมูลศูนย์ “ITSC Corner Co-Working” แล้ว')).toBeInTheDocument();
});

// ---- weekly hours table ---------------------------------------------------------------------

test('hours table lists the 7 Thai weekdays with open/closed switches and times', async () => {
  renderAt('/admin/rooms/1');
  const form = await screen.findByRole('form', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
  const days = within(form).getAllByRole('row').slice(1).map((r) => r.cells[0].textContent);
  expect(days).toEqual(['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์']);
  expect(within(form).getByRole('switch', { name: 'เปิดทำการวันจันทร์' })).toBeChecked();
  expect(within(form).getByRole('switch', { name: 'เปิดทำการวันเสาร์' })).not.toBeChecked();
  expect(within(form).getByLabelText('เวลาเปิดวันจันทร์')).toHaveValue('08:00');
  expect(within(form).getByLabelText('เวลาปิดวันศุกร์')).toHaveValue('20:00');
  expect(within(form).getByLabelText('เวลาเปิดวันอาทิตย์')).toBeDisabled();
});

test('hours: open Saturday 09:00-13:00 and save with PUT, with save feedback', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const form = await screen.findByRole('form', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
  await user.click(within(form).getByRole('switch', { name: 'เปิดทำการวันเสาร์' }));
  fireEvent.change(within(form).getByLabelText('เวลาเปิดวันเสาร์'), { target: { value: '09:00' } });
  fireEvent.change(within(form).getByLabelText('เวลาปิดวันเสาร์'), { target: { value: '13:00' } });
  expect(within(form).getByText('มีการแก้ไขที่ยังไม่ได้บันทึก')).toBeInTheDocument();
  await user.click(within(form).getByRole('button', { name: 'บันทึกเวลาเปิด-ปิด' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PUT')).toEqual({
    url: '/api/rooms/1/hours', method: 'PUT',
    body: { hours: [...MON_FRI, { weekday: 6, open_time: '09:00', close_time: '13:00' }] },
  });
  // g5 P13: the outcome is a toast only — no second message next to the button
  expect(await screen.findByText('บันทึกเวลาเปิด-ปิดแล้ว')).toBeInTheDocument();
  expect(within(form).queryByRole('status')).not.toBeInTheDocument();
  expect(within(form).queryByText('บันทึกเวลาเปิด-ปิดแล้ว')).not.toBeInTheDocument();
  // the header summary follows the saved hours
  expect(await screen.findByText(/ส\. 09:00–13:00 · อา\. ปิด/)).toBeInTheDocument();
});

test('g5 P13: closed days explain their greyed time fields; the centre page has one save button per section', async () => {
  renderAt('/admin/rooms/1');
  const form = await screen.findByRole('form', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
  expect(within(form).getByText(/ติ๊ก ‘เปิด’ เพื่อกำหนดเวลา/)).toBeInTheDocument();
  expect(within(form).getByLabelText('เวลาเปิดวันเสาร์')).toHaveAttribute('title', 'ติ๊ก ‘เปิด’ เพื่อกำหนดเวลา');
  // each card has exactly one save button; only the one with unsaved edits is the blue primary button
  const infoSection = document.getElementById('centre-info');
  const hoursSection = document.getElementById('centre-hours');
  expect(within(infoSection).getAllByRole('button', { name: /^บันทึก/ })).toHaveLength(1);
  expect(within(hoursSection).getAllByRole('button', { name: /^บันทึก/ })).toHaveLength(1);
  const hoursSave = within(hoursSection).getByRole('button', { name: 'บันทึกเวลาเปิด-ปิด' });
  expect(hoursSave.className).not.toMatch(/bg-sky-600/);
  fireEvent.change(within(form).getByLabelText('เวลาปิดวันพุธ'), { target: { value: '19:00' } });
  expect(hoursSave.className).toMatch(/bg-sky-600/);
  expect(within(infoSection).getByRole('button', { name: 'บันทึกข้อมูลศูนย์' }).className).not.toMatch(/bg-sky-600/);
});

test('hours: closing time before opening time shows เวลาปิดต้องหลังเวลาเปิด and does not save', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const form = await screen.findByRole('form', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
  fireEvent.change(within(form).getByLabelText('เวลาปิดวันพุธ'), { target: { value: '07:30' } });
  await user.click(within(form).getByRole('button', { name: 'บันทึกเวลาเปิด-ปิด' }));
  expect(within(form).getByLabelText('เวลาปิดวันพุธ')).toHaveAccessibleDescription('เวลาปิดต้องหลังเวลาเปิด');
  expect(within(form).getByLabelText('เวลาปิดวันพุธ')).toHaveAttribute('aria-invalid', 'true');
  expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  // fixing it clears the message
  fireEvent.change(within(form).getByLabelText('เวลาปิดวันพุธ'), { target: { value: '19:00' } });
  expect(within(form).queryByText('เวลาปิดต้องหลังเวลาเปิด')).not.toBeInTheDocument();
});

test('hours: one button under the table copies the first open day to every open day (not one per row)', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const form = await screen.findByRole('form', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
  fireEvent.change(within(form).getByLabelText('เวลาเปิดวันจันทร์'), { target: { value: '07:30' } });
  fireEvent.change(within(form).getByLabelText('เวลาปิดวันจันทร์'), { target: { value: '18:00' } });
  expect(within(form).getAllByRole('button', { name: /กับทุกวันทำการ/ })).toHaveLength(1);
  await user.click(within(form).getByRole('button', { name: 'ใช้เวลาของวันจันทร์กับทุกวันทำการ' }));
  for (const d of ['อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์']) {
    expect(within(form).getByLabelText(`เวลาเปิดวัน${d}`)).toHaveValue('07:30');
    expect(within(form).getByLabelText(`เวลาปิดวัน${d}`)).toHaveValue('18:00');
  }
  expect(within(form).getByLabelText('เวลาเปิดวันเสาร์')).toHaveValue('08:00'); // closed day untouched
});

test('hours: turning every day off warns that the AC rules will not run, and saves an empty week', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const form = await screen.findByRole('form', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
  for (const d of ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์']) await user.click(within(form).getByRole('switch', { name: `เปิดทำการวัน${d}` }));
  expect(within(form).getByText(/ศูนย์ปิดทุกวัน/)).toBeInTheDocument();
  await user.click(within(form).getByRole('button', { name: 'บันทึกเวลาเปิด-ปิด' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ body: { hours: [] } }));
});

test('hours: a server validation error is shown in Thai', async () => {
  const user = userEvent.setup();
  overrides['PUT /api/rooms/1/hours'] = res(400, { error: 'validation_error' });
  renderAt('/admin/rooms/1');
  const form = await screen.findByRole('form', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
  await user.click(within(form).getByRole('button', { name: 'บันทึกเวลาเปิด-ปิด' }));
  expect(await within(form).findByRole('alert')).toHaveTextContent('ข้อมูลที่กรอกไม่ถูกต้อง');
});

// ---- แอร์ -----------------------------------------------------------------------------------

test('แอร์: shows พิกัดอยู่นอกขอบเขตห้อง when the API says out_of_room, and the valid range', async () => {
  const user = userEvent.setup();
  overrides['POST /api/rooms/1/ac-units'] = res(400, { error: 'out_of_room' });
  renderAt('/admin/rooms/1');
  const ac = await section('แอร์');
  await within(ac).findByText('AC-1');
  expect(within(ac).getByLabelText('x (ม.)')).toHaveAccessibleDescription(/0–23.88/);
  expect(within(ac).getByLabelText('y (ม.)')).toHaveAccessibleDescription(/0–6.31/);
  await user.type(within(ac).getByLabelText('รหัสแอร์'), 'AC-9');
  await user.type(within(ac).getByLabelText('x (ม.)'), '99');
  await user.type(within(ac).getByLabelText('y (ม.)'), '1');
  await user.click(within(ac).getByRole('button', { name: 'เพิ่มแอร์' }));
  expect(await within(ac).findByText('พิกัดอยู่นอกขอบเขตห้อง')).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: '/api/rooms/1/ac-units', body: { code: 'AC-9', x_m: 99, y_m: 1 } });
});

test('แอร์: the table shows the kind (ติดผนัง with its height) of each unit', async () => {
  overrides['GET /api/rooms/1/ac-units'] = res(200, { acUnits: [
    { id: 1, room_id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 3, y_m: 3, active: 1, kind: 'cassette', facing_deg: null, mount_height_m: null },
    { id: 2, room_id: 1, code: 'AC-2', name: 'แอร์ 2', x_m: 0, y_m: 3, active: 1, kind: 'wall', facing_deg: 0, mount_height_m: 2.2 },
  ] });
  renderAt('/admin/rooms/1');
  const ac = await section('แอร์');
  await within(ac).findByText('AC-2');
  const rows = within(ac).getAllByRole('row');
  const kindCell = (code) => rows.find((r) => within(r).queryByText(code)).querySelector('td[data-label="ชนิด"]');
  expect(kindCell('AC-1')).toHaveTextContent(/^ฝังเพดาน$/);
  expect(kindCell('AC-2')).toHaveTextContent('ติดผนัง · สูง 2.20 ม.');
});

test('แอร์: edit a unit inline with PATCH', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const ac = await section('แอร์');
  await user.click(await within(ac).findByRole('button', { name: 'แก้ไข AC-1' }));
  await user.clear(within(ac).getByLabelText('x ของ AC-1'));
  await user.type(within(ac).getByLabelText('x ของ AC-1'), '3.5');
  await user.click(within(ac).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(patches()[0]).toEqual({
    url: '/api/ac-units/1', method: 'PATCH', body: { code: 'AC-1', name: 'แอร์ 1', x_m: 3.5, y_m: 3.155 },
  }));
});

test('แอร์: soft-disables a unit with DELETE only after confirmation', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const ac = await section('แอร์');
  // g5 P27: one action = one plain button (no "⋯" menu with a single item), neutral colour, same slot as เปิดใช้
  expect(within(ac).queryByRole('button', { name: 'เมนูเพิ่มเติม AC-1' })).not.toBeInTheDocument();
  expect(within(ac).queryByRole('button', { name: 'ปิดใช้ AC-1' })).not.toBeInTheDocument();
  await user.click(await within(ac).findByRole('button', { name: 'ปิดใช้ชั่วคราว AC-1' }));
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดใช้แอร์' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/ac-units/1')).toBe(true));
});

// ---- เซนเซอร์ของศูนย์ -------------------------------------------------------------------------

test('centre sensors show name link, formatted MAC, latest value, status, battery and signal label', async () => {
  renderAt('/admin/rooms/1');
  const sec = await section('เซนเซอร์ของศูนย์');
  const row = (await within(sec).findByText('a4:c1:38:ea:79:53')).closest('tr');
  // the name is a link to the detail page (no inline rename input)
  expect(within(row).getByRole('link', { name: 'โต๊ะกลาง' })).toHaveAttribute('href', '/admin/sensors/2');
  expect(within(row).queryByRole('textbox')).not.toBeInTheDocument();
  expect(within(row).getByText('25.1 °C')).toBeInTheDocument();
  expect(within(row).getByText('ออนไลน์')).toBeInTheDocument();
  expect(within(row).getByText(/เมื่อสักครู่|นาทีที่แล้ว/)).toBeInTheDocument();
  expect(within(row).getByText('15%')).toBeInTheDocument();
  expect(within(row).getByText('แบตต่ำ')).toBeInTheDocument();
  expect(within(row).getByText('พอใช้ (-75 dBm)')).toBeInTheDocument();
  expect(within(screen.getByTestId('sensor-row-3')).getByText('ปิดใช้ชั่วคราว')).toBeInTheDocument();
  expect(within(screen.getByTestId('sensor-row-4')).getByText('ยังไม่วางบนผัง')).toBeInTheDocument();
  // the raw MAC without colons never appears
  expect(sec).not.toHaveTextContent('a4c138ea7953');
});

test('centre sensors: no explanation paragraphs and no delete button in rows; hint about inline rename is gone', async () => {
  renderAt('/admin/rooms/1');
  const sec = await section('เซนเซอร์ของศูนย์');
  const row = await within(sec).findByTestId('sensor-row-2');
  expect(within(row).queryByText(/พักเซนเซอร์ที่แบตหมด/)).not.toBeInTheDocument();
  expect(within(row).queryByText(/ใช้เมื่อทิ้งไปแล้ว/)).not.toBeInTheDocument();
  expect(within(sec).queryByRole('button', { name: /ลบเซนเซอร์/ })).not.toBeInTheDocument();
  expect(within(sec).queryByText(/แก้ชื่อในช่อง/)).not.toBeInTheDocument();
  // per row: one primary button + the "⋯" menu
  expect(within(row).getByRole('link', { name: 'ย้ายบนผัง โต๊ะกลาง' })).toHaveAttribute('href', '/floorplan?roomId=1&placeSensor=2');
  expect(within(row).getByRole('button', { name: 'เมนูเพิ่มเติม โต๊ะกลาง' })).toBeInTheDocument();
  expect(within(row).queryByRole('link', { name: /สอบเทียบ|ข้อมูลดิบ/ })).not.toBeInTheDocument();
});

test('centre sensors: the ⋯ menu links to สอบเทียบ and raw data; delete is not in it', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  await user.click(await screen.findByRole('button', { name: 'เมนูเพิ่มเติม โต๊ะกลาง' }));
  const menu = screen.getByRole('menu');
  expect(within(menu).getByRole('menuitem', { name: 'สอบเทียบ' })).toHaveAttribute('href', '/admin/sensors/2?tab=calibration');
  expect(within(menu).getByRole('menuitem', { name: 'ข้อมูลดิบ' })).toHaveAttribute('href', '/admin/sensors/2?tab=raw');
  expect(within(menu).getByRole('menuitem', { name: 'ปิดใช้ชั่วคราว' })).toBeInTheDocument();
  expect(within(menu).getByRole('menuitem', { name: 'ย้ายออกจากศูนย์' })).toBeInTheDocument();
  expect(within(menu).queryByRole('menuitem', { name: /ลบ/ })).not.toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

test('centre sensors: disabling asks first (explanation is in the dialog); enabling a disabled sensor does not', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  await user.click(await screen.findByRole('button', { name: 'เมนูเพิ่มเติม โต๊ะกลาง' }));
  await user.click(screen.getByRole('menuitem', { name: 'ปิดใช้ชั่วคราว' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('โต๊ะกลาง');
  expect(screen.getByRole('dialog')).toHaveTextContent('สีเทา');
  await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
  expect(patches()).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม โต๊ะกลาง' }));
  await user.click(screen.getByRole('menuitem', { name: 'ปิดใช้ชั่วคราว' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดใช้ชั่วคราว' }));
  await waitFor(() => expect(patches()[0]).toMatchObject({ url: '/api/sensors/2', body: { state: 'disabled' } }));
  await user.click(screen.getByRole('button', { name: 'เมนูเพิ่มเติม มุมห้อง' }));
  await user.click(screen.getByRole('menuitem', { name: 'เปิดใช้' }));
  await waitFor(() => expect(patches()[1]).toMatchObject({ url: '/api/sensors/3', body: { state: 'active' } }));
});

test('ย้ายออกจากศูนย์ confirms, then PATCHes roomId null + state unassigned', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  await user.click(await screen.findByRole('button', { name: 'เมนูเพิ่มเติม โต๊ะกลาง' }));
  await user.click(screen.getByRole('menuitem', { name: 'ย้ายออกจากศูนย์' }));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('พบเซนเซอร์ใหม่');
  expect(patches()).toHaveLength(0);
  await user.click(within(dialog).getByRole('button', { name: 'ย้ายออกจากศูนย์' }));
  await waitFor(() => expect(patches()[0]).toEqual({
    url: '/api/sensors/2', method: 'PATCH', body: { roomId: null, x_m: null, y_m: null, state: 'unassigned' },
  }));
  expect(await screen.findByText('ย้าย “โต๊ะกลาง” ออกจากศูนย์แล้ว')).toBeInTheDocument();
});

// ---- พบเซนเซอร์ใหม่ ----------------------------------------------------------------------

test('new sensors: เพิ่มเข้าศูนย์นี้ sets name, roomId and active, then prompts to place it on the plan', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const sec = await section('พบเซนเซอร์ใหม่');
  expect(await within(sec).findByText('a4:c1:38:41:67:e1')).toBeInTheDocument();
  expect(within(sec).getByText('24.7 °C')).toBeInTheDocument();
  await user.click(within(sec).getByRole('button', { name: 'เพิ่มเข้าศูนย์นี้ a4:c1:38:41:67:e1' }));
  await user.clear(within(sec).getByLabelText('ชื่อเซนเซอร์'));
  await user.type(within(sec).getByLabelText('ชื่อเซนเซอร์'), 'หน้าประตู');
  await user.click(within(sec).getByRole('button', { name: 'เพิ่มเข้าITSC Corner Co-Working' }));
  await waitFor(() => expect(patches()[0]).toEqual({
    url: '/api/sensors/1', method: 'PATCH', body: { name: 'หน้าประตู', roomId: 1, state: 'active' },
  }));
  const prompt = await within(sec).findByText('เพิ่ม “หน้าประตู” ในศูนย์ ITSC Corner Co-Working แล้ว');
  const box = prompt.closest('[role="status"]');
  expect(within(box).getByRole('link', { name: 'สอบเทียบ (ไม่บังคับ)' })).toHaveAttribute('href', '/admin/sensors/1?tab=calibration');
  await user.click(within(box).getByRole('link', { name: 'วางบนผังตอนนี้' }));
  expect(screen.getByTestId('where')).toHaveTextContent('/floorplan?roomId=1&placeSensor=1');
});

test('new sensors: an empty name is rejected in Thai under the field', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const sec = await section('พบเซนเซอร์ใหม่');
  await user.click(await within(sec).findByRole('button', { name: 'เพิ่มเข้าศูนย์นี้ a4:c1:38:41:67:e1' }));
  await user.clear(within(sec).getByLabelText('ชื่อเซนเซอร์'));
  await user.click(within(sec).getByRole('button', { name: 'เพิ่มเข้าITSC Corner Co-Working' }));
  expect(within(sec).getByLabelText('ชื่อเซนเซอร์')).toHaveAccessibleDescription(/กรุณาตั้งชื่อเซนเซอร์/);
  expect(patches()).toHaveLength(0);
});

test('new sensors: the page warns at the top when unbound sensors are waiting', async () => {
  renderAt('/admin/rooms/1');
  expect(await screen.findByText(/มีเซนเซอร์ใหม่ 1 ตัวที่ยังไม่ผูกกับศูนย์ใด/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'ดูและเพิ่มเข้าศูนย์นี้' })).toHaveAttribute('href', '#new-sensors');
});

test('new sensors: ปิดใช้ชั่วคราว asks first, then PATCHes state disabled so it stops showing as new', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const sec = await section('พบเซนเซอร์ใหม่');
  await user.click(await within(sec).findByRole('button', { name: 'ปิดใช้ชั่วคราว a4:c1:38:41:67:e1' }));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('a4:c1:38:41:67:e1');
  expect(dialog).toHaveTextContent('ห้องข้าง ๆ');
  await user.click(within(dialog).getByRole('button', { name: 'ยกเลิก' }));
  expect(patches()).toHaveLength(0);
  await user.click(within(sec).getByRole('button', { name: 'ปิดใช้ชั่วคราว a4:c1:38:41:67:e1' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดใช้ชั่วคราว' }));
  await waitFor(() => expect(patches()[0]).toEqual({ url: '/api/sensors/1', method: 'PATCH', body: { state: 'disabled' } }));
  expect(await screen.findByText(/ปิดใช้ “a4:c1:38:41:67:e1” ชั่วคราวแล้ว/)).toBeInTheDocument();
});

test('sensors not used and not in any centre are listed (not ones of a centre) and can be added to this centre', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const sec = await section('เซนเซอร์ที่ปิดใช้');
  expect(await within(sec).findByText('a4:c1:38:00:00:07')).toBeInTheDocument();
  expect(within(sec).queryByText('a4:c1:38:00:00:03')).not.toBeInTheDocument();
  await user.click(within(sec).getByRole('button', { name: 'เพิ่มเข้าศูนย์นี้ a4:c1:38:00:00:07' }));
  await user.clear(within(sec).getByLabelText('ชื่อเซนเซอร์'));
  await user.type(within(sec).getByLabelText('ชื่อเซนเซอร์'), 'ริมหน้าต่าง');
  await user.click(within(sec).getByRole('button', { name: 'เพิ่มเข้าITSC Corner Co-Working' }));
  await waitFor(() => expect(patches()[0]).toEqual({
    url: '/api/sensors/7', method: 'PATCH', body: { name: 'ริมหน้าต่าง', roomId: 1, state: 'active' },
  }));
});

test('new / unused sensors list the MAC (formatted) as a link, with the same vocabulary and no delete or explanation per row', async () => {
  renderAt('/admin/rooms/1');
  const fresh = await section('พบเซนเซอร์ใหม่');
  expect(await within(fresh).findByRole('link', { name: 'รายละเอียด a4:c1:38:41:67:e1' })).toHaveAttribute('href', '/admin/sensors/1');
  expect(within(fresh).queryByRole('button', { name: /ลบเซนเซอร์/ })).not.toBeInTheDocument();
  expect(within(fresh).queryByText(/ห้องข้าง ๆ ที่ gateway/)).not.toBeInTheDocument();
  expect(within(fresh).queryByRole('button', { name: /ไม่ใช้เซนเซอร์นี้/ })).not.toBeInTheDocument();
  const off = await section('เซนเซอร์ที่ปิดใช้');
  expect(await within(off).findByRole('button', { name: /^เปิดใช้ / })).toBeInTheDocument();
  expect(within(off).getByRole('button', { name: 'เพิ่มเข้าศูนย์นี้ a4:c1:38:00:00:07' })).toBeInTheDocument();
  expect(within(off).queryByRole('button', { name: /ลบเซนเซอร์/ })).not.toBeInTheDocument();
});

test('centre sensors: the plan button says ย้ายบนผัง for a placed sensor and วางบนผัง for one that is not placed yet', async () => {
  renderAt('/admin/rooms/1');
  const sec = await section('เซนเซอร์ของศูนย์');
  expect(await within(sec).findByRole('link', { name: 'ย้ายบนผัง โต๊ะกลาง' })).toBeInTheDocument();
  expect(within(screen.getByTestId('sensor-row-4')).getByRole('link', { name: 'วางบนผัง ใหม่ในศูนย์' })).toHaveAttribute('href', '/floorplan?roomId=1&placeSensor=4');
});

test('unused sensors: a switched-off sensor shows one "ปิดใช้ชั่วคราว" badge and a dash, not "ไม่มีข้อมูล" twice; gateway label stays in grey', async () => {
  overrides['GET /api/sensors?state=disabled'] = res(200, { sensors: [{ ...IGNORED, name: 'MI_C' }] });
  renderAt('/admin/rooms/1');
  const off = await section('เซนเซอร์ที่ปิดใช้');
  const link = await within(off).findByRole('link', { name: 'รายละเอียด a4:c1:38:00:00:07' });
  const item = link.closest('li');
  expect(within(item).getAllByText('ปิดใช้ชั่วคราว')).toHaveLength(1); // only the status badge — the row button is "เปิดใช้"
  expect(within(item).queryByText('ไม่มีข้อมูล')).not.toBeInTheDocument();
  expect(within(item).getByText('MI_C')).toBeInTheDocument();
});

test('hours: times are 24-hour selects (not locale-dependent time inputs)', async () => {
  renderAt('/admin/rooms/1');
  const form = await screen.findByRole('form', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
  const open = within(form).getByLabelText('เวลาเปิดวันจันทร์');
  expect(open.tagName).toBe('SELECT');
  const values = [...open.querySelectorAll('option')].map((o) => o.value);
  expect(values).toContain('08:00');
  expect(values).toContain('20:00');
  expect(values.every((v) => /^\d{2}:\d{2}$/.test(v))).toBe(true);
  expect(within(form).getByLabelText('เวลาปิดวันจันทร์')).toHaveValue('20:00');
});

test('hours on a phone: one line of text + an edit button until asked', async () => {
  vi.stubGlobal('matchMedia', (q) => ({ matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const box = await screen.findByLabelText('เวลาเปิด-ปิดแต่ละวัน');
  expect(box.tagName).not.toBe('FORM');
  expect(within(box).getByText(/จ\.–ศ\. 08:00–20:00/)).toBeInTheDocument();
  expect(screen.queryByLabelText('เวลาเปิดวันจันทร์')).not.toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'แก้ไขเวลาเปิด-ปิด' }));
  expect(await screen.findByLabelText('เวลาเปิดวันจันทร์')).toBeInTheDocument();
});

test('g4: a centre sensor that never sent data says "ยังไม่เคยส่งข้อมูล" (light grey), not ออฟไลน์', async () => {
  overrides['GET /api/readings/latest'] = res(200, { sensors: [
    { sensorId: 2, temp: 25.1, ts: Date.now(), online: true, battery: 15, rssi: -75 },
    { sensorId: 4, temp: null, ts: null, online: false, neverReported: true, battery: null },
  ] });
  renderAt('/admin/rooms/1');
  await section('เซนเซอร์ของศูนย์');
  const row = await screen.findByTestId('sensor-row-4');
  const badge = await within(row).findByText('ยังไม่เคยส่งข้อมูล');
  expect(badge).toHaveAttribute('data-tone', 'never');
  expect(within(row).queryByText('ออฟไลน์')).not.toBeInTheDocument();
});

test('g4 P17: with no new and no switched-off sensors the two empty boxes become one line', async () => {
  overrides['GET /api/sensors?state=unassigned'] = res(200, { sensors: [] });
  overrides['GET /api/sensors?state=disabled'] = res(200, { sensors: [MINE[1]] }); // only this centre's own switched-off sensor
  renderAt('/admin/rooms/1');
  await section('เซนเซอร์ของศูนย์');
  expect(await screen.findByText(/^ไม่มีเซนเซอร์ใหม่หรือที่ปิดใช้ — เมื่อเปิดเซนเซอร์ตัวใหม่ใกล้ gateway/)).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'พบเซนเซอร์ใหม่', level: 2 })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'เซนเซอร์ที่ปิดใช้', level: 2 })).not.toBeInTheDocument();
});

test('g4 P17: only the non-empty one of the two sections stays', async () => {
  overrides['GET /api/sensors?state=disabled'] = res(200, { sensors: [] });
  renderAt('/admin/rooms/1');
  expect(await section('พบเซนเซอร์ใหม่')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'เซนเซอร์ที่ปิดใช้', level: 2 })).not.toBeInTheDocument();
  expect(screen.queryByText(/^ไม่มีเซนเซอร์ใหม่หรือที่ปิดใช้/)).not.toBeInTheDocument();
});

test('g4 P17: the "เข้าศูนย์แล้ว" next-step box survives the list becoming empty after the last new sensor was added', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const sec = await section('พบเซนเซอร์ใหม่');
  overrides['GET /api/sensors?state=unassigned'] = res(200, { sensors: [] });
  overrides['GET /api/sensors?state=disabled'] = res(200, { sensors: [] });
  await user.click(await within(sec).findByRole('button', { name: 'เพิ่มเข้าศูนย์นี้ a4:c1:38:41:67:e1' }));
  await user.click(within(sec).getByRole('button', { name: 'เพิ่มเข้าITSC Corner Co-Working' }));
  expect(await screen.findByText(/เพิ่ม “.*” ในศูนย์ ITSC Corner Co-Working แล้ว/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'วางบนผังตอนนี้' })).toBeInTheDocument();
});

test('g4: a never-reported sensor that no centre has installed says "ยังไม่ติดตั้ง" here too (same word as /admin/sensors), not "ยังไม่เคยส่งข้อมูล"', async () => {
  overrides['GET /api/readings/latest'] = res(200, { sensors: [
    { sensorId: 1, temp: null, ts: null, online: false, neverReported: true, battery: null },
    { sensorId: 2, temp: 25.1, ts: Date.now(), online: true, battery: 15, rssi: -75 },
  ] });
  renderAt('/admin/rooms/1');
  const sec = await section('พบเซนเซอร์ใหม่');
  await within(sec.closest('section')).findByText('ยังไม่ติดตั้ง');
  expect(within(sec.closest('section')).queryByText('ยังไม่เคยส่งข้อมูล')).not.toBeInTheDocument();
});

test('g4b mobile cards (centre page): cells without data are cell-empty, cells with data are not', async () => {
  renderAt('/admin/rooms/1');
  await section('เซนเซอร์ของศูนย์');
  const cell = (id, label) => screen.getByTestId(`sensor-row-${id}`).querySelector(`td[data-label="${label}"]`);
  for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) expect(cell(2, l)).not.toHaveClass('cell-empty');
  for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) expect(cell(3, l)).toHaveClass('cell-empty'); // switched off
  for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) expect(cell(4, l)).toHaveClass('cell-empty'); // never reported
});

test('g4b centre sensors: no สอบเทียบ column unless one of the centre sensors is calibrated', async () => {
  renderAt('/admin/rooms/1');
  const sec = await section('เซนเซอร์ของศูนย์');
  await within(sec).findByTestId('sensor-row-2');
  expect(within(sec).queryByRole('columnheader', { name: 'สอบเทียบ' })).not.toBeInTheDocument();
});

test('g4b centre sensors: a calibrated sensor brings the column back with its offset', async () => {
  overrides['GET /api/sensors?roomId=1'] = res(200, { sensors: [{ ...MINE[0], offset_c: -0.3, calibrated_at: 1_700_000_000_000 }, MINE[2]] });
  renderAt('/admin/rooms/1');
  const sec = await section('เซนเซอร์ของศูนย์');
  const row = await within(sec).findByTestId('sensor-row-2');
  expect(within(sec).getByRole('columnheader', { name: 'สอบเทียบ' })).toBeInTheDocument();
  expect(within(row).getByText('offset -0.30 °C')).toBeInTheDocument();
});
