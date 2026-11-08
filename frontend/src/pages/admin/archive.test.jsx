import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RoomsPage from './RoomsPage.jsx';
import CentrePage from './CentrePage.jsx';
import { Toaster } from '../../components/Toast.jsx';

// t11-archive-centre: "ลบศูนย์" = archive (soft delete) with restore. Admin only (the server answers 403 to everyone else).
let role;
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'ทดสอบ', role } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const WEEK = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' }));
const ROOM = { id: 1, name: 'ITSC Corner Co-Working', site: null, width_m: 20, depth_m: 6, height_m: 3, hours: WEEK, archived_at: null };
const GONE = { id: 5, name: 'ห้องเก่า', site: null, width_m: 5, depth_m: 4, height_m: 3, hours: WEEK, archived_at: Date.UTC(2026, 10, 8, 3, 0) };
const calls = [];
let overrides;
let archivedList;

beforeEach(() => {
  role = 'admin';
  calls.length = 0;
  overrides = {};
  archivedList = [GONE];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    if (key === 'GET /api/rooms') return res(200, { rooms: [ROOM] });
    if (key === 'GET /api/rooms?archived=1') return res(200, { rooms: archivedList });
    if (key === 'GET /api/rooms/1') return res(200, { room: ROOM });
    if (key === 'GET /api/rooms/5') return res(200, { room: GONE });
    if (key === 'GET /api/rooms/1/archive-preview') return res(200, { sensors: 3, acUnits: 4, openIncidents: 2 });
    if (key === 'GET /api/sensors' || url.startsWith('/api/sensors')) return res(200, { sensors: [] });
    if (url.endsWith('/ac-units')) return res(200, { acUnits: [] });
    if (url.startsWith('/api/readings/latest')) return res(200, { sensors: [] });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/rooms" element={<RoomsPage />} />
        <Route path="/admin/rooms/:id" element={<CentrePage />} />
      </Routes>
      <Toaster />
    </MemoryRouter>,
  );
}

test('centre page: "ลบศูนย์" opens a dialog with the counts; confirm stays disabled until the exact name is typed', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  const zone = (await screen.findByRole('heading', { name: 'ลบศูนย์', level: 2 })).closest('section');
  await user.click(within(zone).getByRole('button', { name: 'ลบศูนย์' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(dialog).toHaveTextContent('เซนเซอร์ 3 ตัว'));
  expect(dialog).toHaveTextContent('แอร์ 4 ตัว');
  expect(dialog).toHaveTextContent('เหตุการณ์ที่ยังเปิดอยู่ 2 รายการ');
  const confirm = within(dialog).getByRole('button', { name: 'ยืนยันลบศูนย์' });
  expect(confirm).toBeDisabled();
  const input = within(dialog).getByLabelText('พิมพ์ชื่อศูนย์เพื่อยืนยัน');
  await user.type(input, 'ITSC Corner');
  expect(confirm).toBeDisabled();
  await user.clear(input);
  await user.type(input, 'ITSC Corner Co-Working');
  expect(confirm).toBeEnabled();
  expect(calls.some((c) => c.method === 'POST')).toBe(false); // nothing is sent before confirming
});

test('centre page: confirming archives, then opens the centre list with the notice', async () => {
  const user = userEvent.setup();
  overrides['POST /api/rooms/1/archive'] = res(200, { room: { ...ROOM, archived_at: 1 } });
  renderAt('/admin/rooms/1');
  await user.click(await screen.findByRole('button', { name: 'ลบศูนย์' }));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByLabelText('พิมพ์ชื่อศูนย์เพื่อยืนยัน'), 'ITSC Corner Co-Working');
  await user.click(within(dialog).getByRole('button', { name: 'ยืนยันลบศูนย์' }));
  await waitFor(() => expect(calls.find((c) => c.url === '/api/rooms/1/archive')).toMatchObject({ method: 'POST' }));
  expect(await screen.findByRole('heading', { name: 'ตั้งค่าศูนย์', level: 1 })).toBeInTheDocument();
  expect(await screen.findByText('ลบศูนย์แล้ว (กู้คืนได้ที่ ศูนย์ที่ลบแล้ว)')).toBeInTheDocument();
});

test('centre page: Cancel sends nothing and closes the dialog', async () => {
  const user = userEvent.setup();
  renderAt('/admin/rooms/1');
  await user.click(await screen.findByRole('button', { name: 'ลบศูนย์' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'ยกเลิก' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});

test.each(['staff', 'viewer'])('%s never sees the delete button, the deleted-centres section, and never asks for them', async (r) => {
  role = r;
  renderAt('/admin/rooms/1');
  expect(await screen.findByRole('heading', { name: 'ITSC Corner Co-Working', level: 1 })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'ลบศูนย์' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'ลบศูนย์' })).not.toBeInTheDocument();
  expect(calls.some((c) => c.url.includes('archive'))).toBe(false);
  renderAt('/admin/rooms');
  expect((await screen.findAllByRole('heading', { name: 'ตั้งค่าศูนย์', level: 1 })).length).toBeGreaterThan(0);
  expect(screen.queryByText(/ศูนย์ที่ลบแล้ว/)).not.toBeInTheDocument();
  expect(calls.some((c) => c.url.includes('archived=1'))).toBe(false);
});

test('an archived centre opened by URL says it was deleted and offers no delete button', async () => {
  renderAt('/admin/rooms/5');
  expect(await screen.findByRole('heading', { name: 'ห้องเก่า (ลบแล้ว)', level: 1 })).toBeInTheDocument();
  expect(screen.getByText(/ศูนย์นี้ถูกลบแล้ว/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'ลบศูนย์' })).not.toBeInTheDocument();
});

test('an archived centre page links to its incident history, and an admin can restore it right there', async () => {
  const user = userEvent.setup();
  overrides['POST /api/rooms/5/restore'] = res(200, { room: { ...GONE, archived_at: null } });
  renderAt('/admin/rooms/5');
  const link = await screen.findByRole('link', { name: 'เหตุการณ์ของศูนย์นี้' });
  expect(link).toHaveAttribute('href', '/incidents?roomId=5');
  await user.click(screen.getByRole('button', { name: 'กู้คืนศูนย์นี้' }));
  await waitFor(() => expect(calls.find((c) => c.url === '/api/rooms/5/restore')).toMatchObject({ method: 'POST' }));
  expect(await screen.findByRole('heading', { name: 'ตั้งค่าศูนย์', level: 1 })).toBeInTheDocument();
  expect(await screen.findByText('กู้คืนศูนย์แล้ว — ผูกเซนเซอร์ใหม่ที่หน้าเซนเซอร์')).toBeInTheDocument();
});

test.each(['staff', 'viewer'])('an archived centre page: %s sees the history link but no restore button', async (r) => {
  role = r;
  renderAt('/admin/rooms/5');
  expect(await screen.findByRole('link', { name: 'เหตุการณ์ของศูนย์นี้' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'กู้คืนศูนย์นี้' })).not.toBeInTheDocument();
});

test('centre list: collapsible "ศูนย์ที่ลบแล้ว" lists archived centres with date; กู้คืน restores and refreshes', async () => {
  const user = userEvent.setup();
  overrides['POST /api/rooms/5/restore'] = res(200, { room: { ...GONE, archived_at: null } });
  renderAt('/admin/rooms');
  const toggle = await screen.findByRole('button', { name: /ศูนย์ที่ลบแล้ว/ });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('ห้องเก่า')).not.toBeInTheDocument();
  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const item = (await screen.findByText('ห้องเก่า')).closest('li');
  expect(item).toHaveTextContent(/ลบเมื่อ .*2569/);
  archivedList = [];
  await user.click(within(item).getByRole('button', { name: 'กู้คืน ห้องเก่า' }));
  await waitFor(() => expect(calls.find((c) => c.url === '/api/rooms/5/restore')).toMatchObject({ method: 'POST' }));
  expect(await screen.findByText('กู้คืนศูนย์แล้ว — ผูกเซนเซอร์ใหม่ที่หน้าเซนเซอร์')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText('ห้องเก่า')).not.toBeInTheDocument());
});

test('centre list: no archived centres -> the section says there are none', async () => {
  const user = userEvent.setup();
  archivedList = [];
  renderAt('/admin/rooms');
  await user.click(await screen.findByRole('button', { name: /ศูนย์ที่ลบแล้ว/ }));
  expect(await screen.findByText('ยังไม่มีศูนย์ที่ลบ')).toBeInTheDocument();
});
