import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SystemPage from './SystemPage.jsx';
import AuditPage from './AuditPage.jsx';

// these pages are the admin view; read-only staff behaviour is covered in readOnly.test.jsx
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role: 'admin' } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let status;

const entry = (id) => ({ id, at: Date.UTC(2026, 10, 3, 3, 0), user_id: 1, ip: '10.0.0.1', action: `act.${id}`, detail: { k: id } });

beforeEach(() => {
  calls.length = 0;
  status = {
    mqtt: { connected: true, lastMessageAt: Date.now(), received: 120, rejected: 2, invalid: 1 },
    gateways: [{ id: 1, topic: 'sim_gw', online: 1, last_seen: Date.now() }],
    db: { sizeBytes: 5 * 1024 * 1024, rawRows: 4321, m1Rows: 99 },
    storage: { pendingWrites: 0 },
    notifier: { pending: 4, tokenConfigured: false, chatConfigured: true },
    backup: { lastFile: 'backup-1.sqlite', lastAt: Date.now() },
    snapshots: { count: 12 },
    uptimeS: 3700,
    version: '0.1.0',
  };
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    calls.push(url);
    if (url === '/api/system/status') return res(200, status);
    if (url === '/api/users') return res(200, { users: [{ id: 1, username: 'admin', displayName: 'ผู้ดูแล', role: 'admin', active: true }] });
    if (url.startsWith('/api/audit')) {
      const before = Number(new URL(url, 'http://x').searchParams.get('before') ?? 1000);
      const first = before - 1;
      const n = before === 1000 ? 100 : 30; // page 1 full, page 2 short
      return res(200, { entries: Array.from({ length: n }, (_, i) => entry(first - i)) });
    }
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('SystemPage shows each section with red/green state', async () => {
  render(<SystemPage />);
  const mqtt = (await screen.findByText('MQTT')).closest('[data-testid="status-card"]');
  expect(mqtt).toHaveAttribute('data-ok', 'true');
  expect(within(mqtt).getByText(/รับแล้ว 120/)).toBeInTheDocument();
  const notifier = screen.getByText('Telegram').closest('[data-testid="status-card"]');
  expect(notifier).toHaveAttribute('data-ok', 'false'); // token missing
  expect(within(notifier).getByText('ข้อความค้างในคิว 4')).toBeInTheDocument();
});

test('SystemPage labels row counts as the last 24 hours', async () => {
  render(<SystemPage />);
  expect(await screen.findByText(/แถวข้อมูลดิบ 24 ชั่วโมงล่าสุด: 4,321/)).toBeInTheDocument();
});

test('SystemPage flags a disconnected MQTT as not ok', async () => {
  status.mqtt.connected = false;
  render(<SystemPage />);
  const mqtt = (await screen.findByText('MQTT')).closest('[data-testid="status-card"]');
  expect(mqtt).toHaveAttribute('data-ok', 'false');
});

test('SystemPage summarises which parts need attention', async () => {
  render(<SystemPage />);
  expect(await screen.findByTestId('system-summary')).toHaveTextContent('ต้องตรวจสอบ 1 ส่วน: Telegram');
});

test('SystemPage says all is well when every part is ok', async () => {
  status.notifier.tokenConfigured = true;
  render(<SystemPage />);
  expect(await screen.findByTestId('system-summary')).toHaveTextContent('ทุกส่วนทำงานปกติ');
});

test('SystemPage can refresh by hand and reports a failed refresh without hiding the data', async () => {
  const user = userEvent.setup();
  render(<SystemPage />);
  await screen.findByText('MQTT');
  expect(screen.getByText(/อัปเดตล่าสุด/)).toBeInTheDocument();
  fetch.mockImplementationOnce(async () => res(500, {}));
  await user.click(screen.getByRole('button', { name: 'รีเฟรช' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('รีเฟรชไม่สำเร็จ');
  expect(screen.getByText('MQTT')).toBeInTheDocument();
});

test('AuditPage shows user names, Thai action names and readable details', async () => {
  render(<AuditPage />);
  await screen.findByText('act.999');
  const row = screen.getByText('act.999').closest('tr');
  expect(within(row).getByText('ผู้ดูแล (admin)')).toBeInTheDocument();
  expect(within(row).getByText('k: 999')).toBeInTheDocument();
  expect(row.textContent).not.toContain('{');
});

test('AuditPage translates known actions to Thai', async () => {
  fetch.mockImplementation(async (url) => {
    if (url === '/api/users') return res(200, { users: [] });
    return res(200, { entries: [{ id: 5, at: Date.now(), user_id: null, ip: null, action: 'auth.login_failed', detail: { username: 'x' } }] });
  });
  render(<AuditPage />);
  expect(await screen.findByText('เข้าสู่ระบบไม่สำเร็จ')).toBeInTheDocument();
  expect(screen.getByText('auth.login_failed')).toBeInTheDocument();
  expect(screen.getByText('ระบบ')).toBeInTheDocument();
});

test('AuditPage loads 100 rows then loads more using the last id as cursor', async () => {
  const user = userEvent.setup();
  render(<AuditPage />);
  await screen.findByText('act.999');
  expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(101);
  await user.click(screen.getByRole('button', { name: 'โหลดเพิ่ม' }));
  await waitFor(() => expect(calls.some((c) => c.includes('before=900'))).toBe(true));
  await screen.findByText('act.899');
  // short page => no more to load
  expect(screen.queryByRole('button', { name: 'โหลดเพิ่ม' })).not.toBeInTheDocument();
});

test('SystemPage lists every gateway with online state and last-seen time (moved from the devices page)', async () => {
  const old = Date.UTC(2026, 10, 3, 3, 0);
  status.gateways = [
    { id: 1, topic: 'sim_gw', online: 1, last_seen: Date.now() },
    { id: 2, topic: 'gw_floor2', online: 0, last_seen: old },
    { id: 3, topic: 'gw_new', online: 0, last_seen: null },
  ];
  render(<SystemPage />);
  const card = (await screen.findByText('Gateway')).closest('[data-testid="status-card"]');
  expect(card).toHaveAttribute('data-ok', 'false');
  expect(within(card).getByText('ออนไลน์ 1/3')).toBeInTheDocument();
  const row = (topic) => within(card).getByText(topic).closest('tr');
  expect(within(row('sim_gw')).getByText('ออนไลน์')).toHaveAttribute('data-tone', 'ok');
  expect(within(row('sim_gw')).getByText(/เมื่อสักครู่|นาทีที่แล้ว/)).toBeInTheDocument();
  expect(within(row('gw_floor2')).getByText('ออฟไลน์')).toHaveAttribute('data-tone', 'danger');
  expect(row('gw_floor2')).toHaveTextContent(/3\/11\//);
  expect(within(row('gw_new')).getByText('ยังไม่เคยส่งข้อมูล')).toBeInTheDocument();
});

test('AuditPage names the weekly-hours change in Thai', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === '/api/users') return res(200, { users: [] });
    if (url.startsWith('/api/audit')) return res(200, { entries: [{ id: 1, at: Date.now(), user_id: null, ip: null, action: 'devices.room.hours', detail: { id: 1, weekdays: [1, 6] } }] });
    return res(200, {});
  }));
  render(<AuditPage />);
  expect(await screen.findByText('แก้ไขเวลาเปิด-ปิดศูนย์')).toBeInTheDocument();
});
