import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render as rtlRender, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import UsersPage from './UsersPage.jsx';
import { Toaster } from '../../components/Toast.jsx';

// Pages render inside a router (links).
const render = (ui) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

// these pages are the admin view; read-only staff behaviour is covered in readOnly.test.jsx
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role: 'admin' } }) }));

const res = (status, body) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const calls = [];
let overrides;

beforeEach(() => {
  calls.length = 0;
  overrides = {};
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    if (key === 'GET /api/users') return res(200, { users: [
      { id: 1, username: 'admin', displayName: 'ผู้ดูแล', role: 'admin', active: true },
      { id: 2, username: 'staff1', displayName: 'เจ้าหน้าที่ 1', role: 'staff', active: true },
    ] });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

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

async function openDeactivate(user, row) {
  await user.click(within(row).getByRole('button', { name: 'ปิดบัญชี' }));
}

test('UsersPage title matches the menu item', async () => {
  render(<UsersPage />);
  expect(await screen.findByRole('heading', { level: 1, name: 'ผู้ใช้' })).toBeInTheDocument();
});

test('UsersPage maps cannot_modify_self and username_taken to Thai', async () => {
  const user = userEvent.setup();
  overrides['PATCH /api/users/1'] = res(400, { error: 'cannot_modify_self' });
  overrides['POST /api/users'] = res(409, { error: 'username_taken' });
  render(<UsersPage />);
  const row = (await screen.findByLabelText('สิทธิ์ admin')).closest('tr');
  await openDeactivate(user, row);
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
  // g5 P27: a plain button (no single-item ⋯ menu); closing still asks first
  expect(within(row).queryByRole('button', { name: /เมนูเพิ่มเติม/ })).not.toBeInTheDocument();
  await openDeactivate(user, row);
  expect(screen.getByRole('dialog')).toHaveTextContent('staff1');
  await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  await openDeactivate(user, row);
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

test('UsersPage role hint tells that a viewer can export reports', async () => {
  const user = userEvent.setup();
  render(<UsersPage />);
  await screen.findByText('staff1');
  // default role in the create form is viewer
  expect(screen.getByLabelText('สิทธิ์')).toHaveAccessibleDescription(/ส่งออกรายงาน CSV\/PDF/);
  expect(screen.getByLabelText('สิทธิ์')).not.toHaveAccessibleDescription(/อย่างเดียว/);
  await user.selectOptions(screen.getByLabelText('สิทธิ์'), 'staff');
  expect(screen.getByLabelText('สิทธิ์')).toHaveAccessibleDescription(/ส่งออกรายงาน/);
});

test('UsersPage shows account state as a badge', async () => {
  render(<UsersPage />);
  const row = (await screen.findByLabelText('สิทธิ์ staff1')).closest('tr');
  expect(within(row).getByText('ใช้งาน')).toHaveAttribute('data-tone', 'ok');
});

test('g5 P27: a closed account keeps its buttons in the same order (รีเซ็ตรหัส, then the on/off switch)', async () => {
  overrides['GET /api/users'] = res(200, { users: [
    { id: 2, username: 'staff1', displayName: 'เจ้าหน้าที่ 1', role: 'staff', active: true },
    { id: 3, username: 'old1', displayName: 'คนเก่า', role: 'viewer', active: false },
  ] });
  render(<UsersPage />);
  const rowOf = async (u) => (await screen.findByLabelText(`สิทธิ์ ${u}`)).closest('tr');
  const namesIn = (row) => within(row).getAllByRole('button').map((b) => b.textContent);
  expect(namesIn(await rowOf('staff1'))).toEqual(['รีเซ็ตรหัส', 'ปิดบัญชี']);
  expect(namesIn(await rowOf('old1'))).toEqual(['รีเซ็ตรหัส', 'เปิดบัญชี']);
});
