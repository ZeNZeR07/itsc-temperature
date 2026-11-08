import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GatewaysPage from './GatewaysPage.jsx';

vi.mock('../../hooks/useSocket.js', () => ({
  useSocket: () => {},
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: () => {},
}));
let role;
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'ทดสอบ', role } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
let status;
const gw = (over) => ({ id: 1, topic: 'sim_gw', name: 'sim_gw', online: true, last_seen: Date.now(), sensorsHeard: 2, mqtt: { hasPassword: true, setAt: Date.UTC(2026, 10, 3, 3, 0) }, ...over });

beforeEach(() => {
  role = 'admin';
  status = {
    gateways: [gw(), gw({ id: 2, topic: 'gw_floor2', name: 'ชั้น 2', online: false, last_seen: Date.now() - 3600_000, sensorsHeard: 0, mqtt: { hasPassword: false, setAt: null } })],
  };
  vi.stubGlobal('fetch', vi.fn(async () => res(200, status)));
});
afterEach(() => vi.unstubAllGlobals());

const renderPage = () => render(<MemoryRouter initialEntries={['/admin/gateways']}><Routes><Route path="/admin/gateways" element={<GatewaysPage />} /></Routes></MemoryRouter>);

test('gateways page: full-width table with name, topic, status, last seen, sensors heard and MQTT password state', async () => {
  renderPage();
  const table = await screen.findByRole('table');
  expect(table).toHaveClass('data-table', 'table-stack'); // cards on phones
  const heads = within(table).getAllByRole('columnheader').map((h) => h.textContent.trim());
  expect(heads).toEqual(expect.arrayContaining(['ชื่อ', 'Topic', 'สถานะ', 'เห็นล่าสุด', 'ได้ยินเซนเซอร์', 'รหัสผ่าน MQTT']));
  const row = within(table).getByText('ชั้น 2').closest('tr');
  expect(row).toHaveTextContent('gw_floor2');
  expect(within(row).getByText('ออฟไลน์')).toBeInTheDocument();
  expect(row).toHaveTextContent('ยังไม่ตั้ง'); // short badge, not the column header repeated in every row
  expect(row).not.toHaveTextContent('ยังไม่ตั้งรหัสผ่าน MQTT');
  expect(within(table).getByText('sim_gw', { selector: 'td [data-gw-name]' }).closest('tr')).toHaveTextContent('2 ตัว');
});

test('firmware and IP columns appear only when the server sends them (ready for t14)', async () => {
  const first = renderPage();
  await screen.findByRole('table');
  expect(screen.queryByRole('columnheader', { name: 'เฟิร์มแวร์' })).not.toBeInTheDocument();
  first.unmount();
  status.gateways = [gw({ firmware: 'Tasmota 14.1', ip: '192.168.1.50' })];
  renderPage();
  expect(await screen.findByRole('columnheader', { name: 'เฟิร์มแวร์' })).toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'IP' })).toBeInTheDocument();
  expect(screen.getByText('Tasmota 14.1')).toBeInTheDocument();
  expect(screen.getByText('192.168.1.50')).toBeInTheDocument();
});

test('a row has one link to its settings page (rename lives there) and one "⋯" menu with the password + delete actions', async () => {
  const user = userEvent.setup();
  renderPage();
  const row = (await screen.findByText('ชั้น 2')).closest('tr');
  const names = within(row).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
  expect(names).toEqual(['เมนูเพิ่มเติม gw_floor2']);
  expect(within(row).getByRole('link', { name: 'ตั้งค่า ชั้น 2' })).toHaveAttribute('href', '/admin/gateways/2');
  expect(within(row).queryByRole('button', { name: /ตั้งชื่อ/ })).not.toBeInTheDocument(); // rename is on the settings page only
  expect(within(row).queryByRole('button', { name: /ลบ gateway/ })).not.toBeInTheDocument();
  await user.click(within(row).getByRole('button', { name: 'เมนูเพิ่มเติม gw_floor2' }));
  expect(within(row).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['สร้างรหัสผ่าน MQTT', 'ลบ gateway']);
  expect(screen.queryByText(/เลิกใช้|กลับมาใช้/)).not.toBeInTheDocument();
});

test('a gateway that never sent data shows "รอติดตั้ง", not a red "ออฟไลน์"', async () => {
  status.gateways = [gw(), gw({ id: 3, topic: 'gw_new', name: 'gw_new', online: false, last_seen: null, sensorsHeard: 0, mqtt: { hasPassword: false, setAt: null } })];
  renderPage();
  const row = (await screen.findByText('gw_new', { selector: 'td [data-gw-name]' })).closest('tr');
  expect(within(row).getByText('รอติดตั้ง')).toBeInTheDocument();
  expect(within(row).queryByText('ออฟไลน์')).not.toBeInTheDocument();
});

test('staff see the table read-only: no action buttons, no add button, no "⋯" menu', async () => {
  role = 'staff';
  renderPage();
  const table = await screen.findByRole('table');
  expect(within(table).queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'เพิ่มแบบตั้งค่าเอง' })).not.toBeInTheDocument();
});

test('empty state when no gateway has sent data yet', async () => {
  status.gateways = [];
  renderPage();
  expect(await screen.findByText(/ยังไม่มี gateway/)).toBeInTheDocument();
});

test('admin: "ติดตั้ง gateway" button and gateway names link to the settings page; staff get neither', async () => {
  const first = renderPage();
  await screen.findByRole('table');
  expect(screen.getByRole('link', { name: 'ติดตั้ง gateway' })).toHaveAttribute('href', '/admin/gateways/install');
  expect(screen.getByRole('link', { name: 'ชั้น 2' })).toHaveAttribute('href', '/admin/gateways/2');
  first.unmount();
  role = 'staff';
  renderPage();
  await screen.findByRole('table');
  expect(screen.queryByRole('link', { name: 'ติดตั้ง gateway' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'ชั้น 2' })).not.toBeInTheDocument();
  expect(screen.getByText('ชั้น 2')).toBeInTheDocument();
});

test('firmware is shown as "Tasmota 16.0.0", not the raw build string', async () => {
  status.gateways = [gw({ firmware: '16.0.0(tasmota32-bluetooth)' })];
  renderPage();
  expect(await screen.findByText('Tasmota 16.0.0')).toBeInTheDocument();
  expect(screen.queryByText(/tasmota32-bluetooth/)).toBeNull();
});
