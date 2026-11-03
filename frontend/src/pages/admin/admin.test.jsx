import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render as rtlRender, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import DevicesPage from './DevicesPage.jsx';
import RoomsPage from './RoomsPage.jsx';
import UsersPage from './UsersPage.jsx';
import { Toaster } from '../../components/Toast.jsx';

// RoomsPage links to the floor plan, so pages render inside a router.
const render = (ui) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

const res = (status, body) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const calls = [];
let overrides;

const ROOM = { id: 1, name: 'ITSC Corner Co-Working', site: null, width_m: 23.88, depth_m: 6.31, height_m: 3.2, open_time: '08:00', close_time: '20:00', open_days: '1,2,3,4,5' };

beforeEach(() => {
  calls.length = 0;
  overrides = {};
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    if (key === 'GET /api/sensors') {
      return res(200, { sensors: [
        { id: 1, mac: 'a4c1384167e1', name: 'MI_A4C1384167E1', room_id: null, state: 'unassigned', x_m: null, y_m: null, gateway_id: 1 },
        { id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3, gateway_id: 1 },
      ] });
    }
    if (key === 'GET /api/gateways') return res(200, { gateways: [{ id: 1, topic: 'sim_gw', name: 'sim_gw', online: 1, last_seen: Date.now() }] });
    if (key === 'GET /api/rooms') return res(200, { rooms: [ROOM] });
    if (key.startsWith('GET /api/readings/latest')) return res(200, { sensors: [{ sensorId: 1, temp: 24.7, ts: Date.now() }] });
    if (key === 'GET /api/rooms/1/ac-units') return res(200, { acUnits: [{ id: 1, room_id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 2.985, y_m: 3.155, active: 1 }] });
    if (key === 'GET /api/users') return res(200, { users: [
      { id: 1, username: 'admin', displayName: 'ผู้ดูแล', role: 'admin', active: true },
      { id: 2, username: 'staff1', displayName: 'เจ้าหน้าที่ 1', role: 'staff', active: true },
    ] });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('DevicesPage binds an unassigned sensor with name and room', async () => {
  const user = userEvent.setup();
  render(<DevicesPage />);
  const section = (await screen.findByText('เซนเซอร์ใหม่ที่ยังไม่ผูก')).closest('section');
  expect(await within(section).findByText('a4c1384167e1')).toBeInTheDocument();
  expect(within(section).getByText('24.7 °C')).toBeInTheDocument();
  await user.click(within(section).getByRole('button', { name: 'ตั้งชื่อและผูกห้อง' }));
  await user.clear(screen.getByLabelText('ชื่อเซนเซอร์'));
  await user.type(screen.getByLabelText('ชื่อเซนเซอร์'), 'หน้าประตู');
  await user.selectOptions(screen.getByLabelText('ห้อง'), '1');
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
    url: '/api/sensors/1',
    body: { name: 'หน้าประตู', roomId: 1, state: 'active' },
  });
});

test('DevicesPage bind without a room shows the error under the room field', async () => {
  const user = userEvent.setup();
  render(<DevicesPage />);
  const section = (await screen.findByText('เซนเซอร์ใหม่ที่ยังไม่ผูก')).closest('section');
  await user.click(await within(section).findByRole('button', { name: 'ตั้งชื่อและผูกห้อง' }));
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  expect(screen.getByLabelText('ห้อง')).toHaveAccessibleDescription('ต้องเลือกห้องก่อนเปิดใช้งานเซนเซอร์');
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
});

test('DevicesPage table shows the latest value and last-seen time', async () => {
  render(<DevicesPage />);
  const table = (await screen.findByText('เซนเซอร์ทั้งหมด')).closest('section');
  const row = (await within(table).findByText('a4c1384167e1')).closest('tr');
  expect(within(row).getByText('24.7 °C')).toBeInTheDocument();
  expect(within(row).getByText(/เมื่อสักครู่|นาทีที่แล้ว/)).toBeInTheDocument();
});

test('DevicesPage asks before disabling a sensor', async () => {
  const user = userEvent.setup();
  render(<DevicesPage />);
  const select = await screen.findByLabelText('สถานะ a4c138ea7953');
  await user.selectOptions(select, 'disabled');
  expect(screen.getByRole('dialog')).toHaveTextContent('โต๊ะกลาง');
  await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  expect(select).toHaveValue('active');
  await user.selectOptions(select, 'disabled');
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดใช้งาน' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/api/sensors/2', body: { state: 'disabled' } }));
});

test('DevicesPage renames on Enter and confirms with a toast', async () => {
  const user = userEvent.setup();
  render(<><DevicesPage /><Toaster /></>);
  const input = await screen.findByLabelText('ชื่อ a4c138ea7953');
  await user.clear(input);
  await user.type(input, 'ประตูหลัง{Enter}');
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/api/sensors/2', body: { name: 'ประตูหลัง' } }));
  expect(await screen.findByRole('status')).toHaveTextContent('บันทึกชื่อ “ประตูหลัง” แล้ว');
});

test('DevicesPage lists gateways', async () => {
  render(<DevicesPage />);
  expect(await screen.findByText('Gateway')).toBeInTheDocument();
  expect((await screen.findAllByText('sim_gw')).length).toBeGreaterThan(0);
});

test('RoomsPage shows พิกัดอยู่นอกขอบเขตห้อง when the API says out_of_room', async () => {
  const user = userEvent.setup();
  overrides['POST /api/rooms/1/ac-units'] = res(400, { error: 'out_of_room' });
  render(<RoomsPage />);
  await screen.findByText('AC-1');
  await user.type(screen.getByLabelText('รหัสแอร์'), 'AC-9');
  await user.type(screen.getByLabelText('x (ม.)'), '99');
  await user.type(screen.getByLabelText('y (ม.)'), '1');
  await user.click(screen.getByRole('button', { name: 'เพิ่มแอร์' }));
  expect(await screen.findByText('พิกัดอยู่นอกขอบเขตห้อง')).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'POST')).toMatchObject({
    url: '/api/rooms/1/ac-units',
    body: { code: 'AC-9', x_m: 99, y_m: 1 },
  });
});

test('RoomsPage soft-disables an AC with DELETE after confirmation', async () => {
  const user = userEvent.setup();
  render(<RoomsPage />);
  await screen.findByText('AC-1');
  await user.click(screen.getByRole('button', { name: 'ปิดใช้ AC-1' }));
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดใช้แอร์' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/ac-units/1')).toBe(true));
});

test('RoomsPage room form validates days and times in Thai before sending', async () => {
  const user = userEvent.setup();
  render(<RoomsPage />);
  await screen.findByText('AC-1');
  await user.click(screen.getByRole('button', { name: 'เพิ่มห้องใหม่' }));
  const form = screen.getByRole('button', { name: 'เพิ่มห้อง' }).closest('form');
  await user.type(within(form).getByLabelText('ชื่อห้อง'), 'ห้องประชุม');
  await user.type(within(form).getByLabelText('กว้าง (ม.)'), '5');
  await user.type(within(form).getByLabelText('ลึก (ม.)'), '4');
  for (const d of ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.']) await user.click(within(form).getByLabelText(d));
  fireEvent.change(within(form).getByLabelText('เวลาปิด'), { target: { value: '07:00' } });
  await user.click(within(form).getByRole('button', { name: 'เพิ่มห้อง' }));
  expect(within(form).getByText('เลือกวันเปิดทำการอย่างน้อย 1 วัน')).toBeInTheDocument();
  expect(within(form).getByLabelText('เวลาปิด')).toHaveAccessibleDescription('เวลาปิดต้องหลังเวลาเปิด');
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});

test('RoomsPage adding a room confirms with a toast', async () => {
  const user = userEvent.setup();
  overrides['POST /api/rooms'] = res(201, { room: { ...ROOM, id: 2, name: 'ห้องประชุม' } });
  render(<><RoomsPage /><Toaster /></>);
  await screen.findByText('AC-1');
  await user.click(screen.getByRole('button', { name: 'เพิ่มห้องใหม่' }));
  const form = screen.getByRole('button', { name: 'เพิ่มห้อง' }).closest('form');
  await user.type(within(form).getByLabelText('ชื่อห้อง'), 'ห้องประชุม');
  await user.type(within(form).getByLabelText('กว้าง (ม.)'), '5');
  await user.type(within(form).getByLabelText('ลึก (ม.)'), '4');
  await user.click(within(form).getByRole('button', { name: 'เพิ่มห้อง' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: '/api/rooms' }));
  expect(await screen.findByRole('status')).toHaveTextContent('เพิ่มห้อง “ห้องประชุม” แล้ว');
});

test('RoomsPage tells the admin the valid AC coordinate range', async () => {
  render(<RoomsPage />);
  await screen.findByText('AC-1');
  expect(screen.getByLabelText('x (ม.)')).toHaveAccessibleDescription(/0–23.88/);
  expect(screen.getByLabelText('y (ม.)')).toHaveAccessibleDescription(/0–6.31/);
  expect(screen.getByRole('link', { name: 'แก้ไขผัง' })).toHaveAttribute('href', '/floorplan?roomId=1');
});

test('UsersPage creates a user', async () => {
  const user = userEvent.setup();
  render(<UsersPage />);
  await screen.findByText('staff1');
  await user.type(screen.getByLabelText('ชื่อผู้ใช้'), 'newuser');
  await user.type(screen.getByLabelText('ชื่อที่แสดง'), 'ผู้ใช้ใหม่');
  await user.type(screen.getByLabelText('รหัสผ่าน'), 'longenough123');
  await user.selectOptions(screen.getByLabelText('สิทธิ์'), 'viewer');
  await user.click(screen.getByRole('button', { name: 'เพิ่มผู้ใช้' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeTruthy());
  expect(calls.find((c) => c.method === 'POST').body).toEqual({
    username: 'newuser', displayName: 'ผู้ใช้ใหม่', password: 'longenough123', role: 'viewer',
  });
});

test('UsersPage maps cannot_modify_self and username_taken to Thai', async () => {
  const user = userEvent.setup();
  overrides['PATCH /api/users/1'] = res(400, { error: 'cannot_modify_self' });
  overrides['POST /api/users'] = res(409, { error: 'username_taken' });
  render(<UsersPage />);
  const row = (await screen.findByLabelText('สิทธิ์ admin')).closest('tr');
  await user.click(within(row).getByRole('button', { name: 'ปิดบัญชี' }));
  // deactivating now asks for confirmation first
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดบัญชี' }));
  expect(await screen.findByText('ไม่สามารถเปลี่ยนสิทธิ์หรือปิดบัญชีของตัวเองได้')).toBeInTheDocument();

  await user.type(screen.getByLabelText('ชื่อผู้ใช้'), 'staff1');
  await user.type(screen.getByLabelText('ชื่อที่แสดง'), 'x');
  await user.type(screen.getByLabelText('รหัสผ่าน'), 'longenough123');
  await user.click(screen.getByRole('button', { name: 'เพิ่มผู้ใช้' }));
  expect(await screen.findByText('ชื่อผู้ใช้นี้ถูกใช้แล้ว')).toBeInTheDocument();
});

test('UsersPage asks before deactivating; cancel sends nothing', async () => {
  const user = userEvent.setup();
  render(<UsersPage />);
  const row = (await screen.findByLabelText('สิทธิ์ staff1')).closest('tr');
  await user.click(within(row).getByRole('button', { name: 'ปิดบัญชี' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('staff1');
  await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  await user.click(within(row).getByRole('button', { name: 'ปิดบัญชี' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดบัญชี' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/api/users/2', body: { active: false } }));
});

test('UsersPage confirms a role change before sending it', async () => {
  const user = userEvent.setup();
  render(<UsersPage />);
  await user.selectOptions(await screen.findByLabelText('สิทธิ์ staff1'), 'admin');
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'เปลี่ยนสิทธิ์' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/api/users/2', body: { role: 'admin' } }));
});

test('UsersPage resets a password in a dialog with Thai validation, then toasts', async () => {
  const user = userEvent.setup();
  render(<><UsersPage /><Toaster /></>);
  const row = (await screen.findByLabelText('สิทธิ์ staff1')).closest('tr');
  await user.click(within(row).getByRole('button', { name: 'รีเซ็ตรหัส' }));
  const dialog = screen.getByRole('dialog');
  await user.type(within(dialog).getByLabelText('รหัสผ่านใหม่'), 'short');
  await user.click(within(dialog).getByRole('button', { name: 'บันทึกรหัสผ่าน' }));
  expect(within(dialog).getByText('รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร')).toBeInTheDocument();
  await user.clear(within(dialog).getByLabelText('รหัสผ่านใหม่'));
  await user.type(within(dialog).getByLabelText('รหัสผ่านใหม่'), 'longenough123');
  await user.type(within(dialog).getByLabelText('ยืนยันรหัสผ่านใหม่'), 'different123');
  await user.click(within(dialog).getByRole('button', { name: 'บันทึกรหัสผ่าน' }));
  expect(within(dialog).getByText('รหัสผ่านทั้งสองช่องไม่ตรงกัน')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  await user.clear(within(dialog).getByLabelText('ยืนยันรหัสผ่านใหม่'));
  await user.type(within(dialog).getByLabelText('ยืนยันรหัสผ่านใหม่'), 'longenough123');
  await user.click(within(dialog).getByRole('button', { name: 'บันทึกรหัสผ่าน' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/api/users/2', body: { password: 'longenough123' } }));
  expect(await screen.findByRole('status')).toHaveTextContent('เปลี่ยนรหัสผ่านของ staff1 แล้ว');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('UsersPage create form shows Thai errors under the fields and does not POST', async () => {
  const user = userEvent.setup();
  render(<UsersPage />);
  await screen.findByText('staff1');
  await user.type(screen.getByLabelText('ชื่อผู้ใช้'), 'New User');
  await user.type(screen.getByLabelText('ชื่อที่แสดง'), 'x');
  await user.type(screen.getByLabelText('รหัสผ่าน'), 'short');
  await user.click(screen.getByRole('button', { name: 'เพิ่มผู้ใช้' }));
  expect(screen.getByLabelText('ชื่อผู้ใช้')).toHaveAccessibleDescription(/ใช้ได้เฉพาะ a-z ตัวพิมพ์เล็ก/);
  expect(screen.getByLabelText('ชื่อผู้ใช้')).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByLabelText('รหัสผ่าน')).toHaveAccessibleDescription(/รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร/);
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});

test('UsersPage shows account state as a badge', async () => {
  render(<UsersPage />);
  const row = (await screen.findByLabelText('สิทธิ์ staff1')).closest('tr');
  expect(within(row).getByText('ใช้งาน')).toHaveAttribute('data-tone', 'ok');
});
