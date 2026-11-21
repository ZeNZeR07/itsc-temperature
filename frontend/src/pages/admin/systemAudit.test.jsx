import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import SystemPage from './SystemPage.jsx';
import AuditPage from './AuditPage.jsx';

// these pages are the admin view; read-only staff behaviour is covered in readOnly.test.jsx
let role = 'admin';
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role } }) }));
let narrow = false;
vi.mock('../../hooks/useMediaQuery.js', () => ({ NARROW_QUERY: '(max-width: 640px)', useMediaQuery: () => narrow }));
const renderPage = () => render(<MemoryRouter><SystemPage /></MemoryRouter>);

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let status;

const entry = (id) => ({ id, at: Date.UTC(2026, 10, 3, 3, 0), user_id: 1, username: 'admin', display_name: 'ผู้ดูแล', ip: '10.0.0.1', action: `act.${id}`, detail: { k: id } });

beforeEach(() => {
  calls.length = 0;
  role = 'admin';
  narrow = false;
  status = {
    startedAt: Date.UTC(2026, 10, 3, 3, 0),
    mqtt: { connected: true, lastMessageAt: Date.now(), received: 120, rejected: 2, invalid: 1 },
    gateways: [{ id: 1, topic: 'sim_gw', online: 1, last_seen: Date.now() }],
    db: { sizeBytes: 5 * 1024 * 1024, rawRows: 4321, m1Rows: 99 },
    storage: { pendingWrites: 0 },
    notifier: { pending: 4, tokenConfigured: false, chatConfigured: true, lastSentAt: null, lastError: null },
    backup: { lastFile: 'backup-1.sqlite', lastAt: Date.now() - 3600_000, count: 5, error: null, running: false, level: 'ok' },
    snapshots: { count: 12 },
    uptimeS: 3700,
    version: '0.1.0',
  };
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    calls.push(url);
    if (url === '/api/system/status') return res(200, status);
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
  renderPage();
  const mqtt = (await screen.findByText('MQTT', { selector: 'h2' })).closest('[data-testid="status-card"]');
  expect(mqtt).toHaveAttribute('data-ok', 'true');
  expect(within(mqtt).getByText(/รับแล้ว 120/)).toBeInTheDocument();
  const notifier = screen.getByText('Telegram', { selector: 'h2' }).closest('[data-testid="status-card"]');
  expect(notifier).toHaveAttribute('data-ok', 'false'); // token missing
  expect(within(notifier).getByText('ข้อความค้างในคิว 4')).toBeInTheDocument();
});

test('SystemPage labels row counts as the last 24 hours', async () => {
  renderPage();
  expect(await screen.findByText(/แถวข้อมูลดิบ 24 ชั่วโมงล่าสุด: 4,321/)).toBeInTheDocument();
});

test('SystemPage flags a disconnected MQTT as not ok', async () => {
  status.mqtt.connected = false;
  renderPage();
  const mqtt = (await screen.findByText('MQTT', { selector: 'h2' })).closest('[data-testid="status-card"]');
  expect(mqtt).toHaveAttribute('data-ok', 'false');
});

test('SystemPage summarises which parts need attention', async () => {
  renderPage();
  expect(await screen.findByTestId('system-summary')).toHaveTextContent('ต้องตรวจสอบ 1 ส่วน: Telegram');
});

test('SystemPage says all is well when every part is ok', async () => {
  status.notifier.tokenConfigured = true;
  renderPage();
  expect(await screen.findByTestId('system-summary')).toHaveTextContent('ทุกส่วนทำงานปกติ');
});

test('SystemPage can refresh by hand and reports a failed refresh without hiding the data', async () => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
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
    return res(200, { entries: [{ id: 5, at: Date.now(), user_id: null, ip: null, action: 'auth.login_failed', detail: { username: 'x' } }] });
  });
  render(<AuditPage />);
  expect(await screen.findByText('เข้าสู่ระบบไม่สำเร็จ')).toBeInTheDocument();
  expect(within(screen.getByRole('table')).getByTitle('auth.login_failed')).toBeInTheDocument();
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

const gw = (over) => ({ id: 1, topic: 'sim_gw', name: 'sim_gw', online: true, last_seen: Date.now(), sensorsHeard: 1, mqtt: { hasPassword: true, setAt: 1 }, ...over });
const cardOf = (title) => screen.getByText(title, { selector: 'h2' }).closest('[data-testid="status-card"]');

test('Gateway card: "ออนไลน์ x/y" and one compact line per gateway, offline first, no buttons, link to the manage page', async () => {
  status.gateways = [
    gw({ sensorsHeard: 3 }),
    gw({ id: 2, topic: 'gw_floor2', name: 'ชั้น 2', online: false, last_seen: Date.now() - 12 * 60_000, sensorsHeard: 0, mqtt: { hasPassword: false, setAt: null } }),
    gw({ id: 3, topic: 'gw_new', name: 'gw_new', online: false, last_seen: null, sensorsHeard: 0, mqtt: { hasPassword: false, setAt: null } }),
  ];
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  const card = cardOf('Gateway');
  expect(card).toHaveAttribute('data-ok', 'false');
  expect(within(card).getByText('ออนไลน์ 1/3 · รอติดตั้ง 1 ตัว')).toBeInTheDocument();
  const items = within(card).getAllByRole('listitem');
  expect(items).toHaveLength(3);
  expect(items[0]).toHaveTextContent('ชั้น 2'); // offline first
  expect(items[0]).toHaveTextContent('gw_floor2'); // topic in small grey text because the name differs
  expect(items[0]).toHaveTextContent('12 นาทีก่อน');
  expect(items[0]).toHaveTextContent('ยังไม่ตั้งรหัส');
  expect(items[1]).toHaveTextContent('gw_new');
  expect(items[1]).toHaveTextContent('รอติดตั้ง'); // never sent data: waiting for installation, listed after the real offline ones
  expect(items[2]).toHaveTextContent('sim_gw');
  expect(items[2]).toHaveTextContent('เมื่อสักครู่');
  expect(items[2]).toHaveTextContent('ได้ยินเซนเซอร์ 3 ตัว');
  expect(items[2]).not.toHaveTextContent('ยังไม่ตั้งรหัส');
  expect(within(card).queryByRole('button')).not.toBeInTheDocument();
  expect(within(card).getByRole('link', { name: /จัดการ gateway/ })).toHaveAttribute('href', '/admin/gateways');
});

test('Gateway card: a gateway that was added but never sent data is "รอติดตั้ง" = yellow, not red; a real offline one is red', async () => {
  status.notifier = { ...status.notifier, tokenConfigured: true }; // nothing else is wrong
  status.gateways = [gw(), gw({ id: 3, topic: 'gw_new', name: 'gw_new', online: false, last_seen: null, sensorsHeard: 0, mqtt: { hasPassword: true, setAt: 1 } })];
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(cardOf('Gateway')).toHaveAttribute('data-level', 'warning');
  expect(screen.getByTestId('system-summary')).toHaveTextContent(/ควรจับตา/);
  expect(screen.getByTestId('system-summary')).not.toHaveTextContent('ต้องตรวจสอบ');
  cleanup();
  status.gateways = [gw(), gw({ id: 2, topic: 'gw_down', name: 'gw_down', online: false, last_seen: Date.now() - 3600_000 })];
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(cardOf('Gateway')).toHaveAttribute('data-level', 'error');
  expect(screen.getByTestId('system-summary')).toHaveTextContent(/ต้องตรวจสอบ \d+ ส่วน:.*Gateway/);
});

test('Gateway card: nothing online at all is red even if the only gateways are waiting for installation', async () => {
  status.gateways = [gw({ online: false, last_seen: null, sensorsHeard: 0 })];
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(cardOf('Gateway')).toHaveAttribute('data-level', 'error');
});

test('Gateway card has no mention of retired gateways', async () => {
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(cardOf('Gateway')).not.toHaveTextContent('เลิกใช้');
});

test('Gateway card on a phone shows the first 5 gateways and a "ดูทั้งหมด (n)" link', async () => {
  narrow = true;
  status.gateways = Array.from({ length: 8 }, (_, i) => gw({ id: i + 1, topic: `gw_${i + 1}`, name: `gw_${i + 1}` }));
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  const card = cardOf('Gateway');
  expect(within(card).getAllByRole('listitem')).toHaveLength(5);
  expect(within(card).getByRole('link', { name: 'ดูทั้งหมด (8)' })).toHaveAttribute('href', '/admin/gateways');
});

test('cards stay in a fixed order: MQTT, Gateway, ฐานข้อมูล, การเขียนข้อมูล, Telegram, Backup', async () => {
  status.mqtt.connected = false;
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  const titles = screen.getAllByTestId('status-card').map((c) => c.querySelector('h2').textContent);
  const expected = ['MQTT', 'Gateway', 'ฐานข้อมูล', 'การเขียนข้อมูล', 'Telegram', 'Backup และ snapshot'];
  expect(titles.map((t, i) => t.startsWith(expected[i]))).toEqual(expected.map(() => true));
});

test('banner names the problem cards as links that scroll to and highlight the card', async () => {
  const user = userEvent.setup();
  status.mqtt.connected = false;
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  renderPage();
  const banner = await screen.findByTestId('system-summary');
  expect(banner).toHaveTextContent('ต้องตรวจสอบ 2 ส่วน: MQTT, Telegram');
  const link = within(banner).getByRole('link', { name: 'Telegram' });
  expect(link).toHaveAttribute('href', '#card-telegram');
  await user.click(link);
  expect(scroll).toHaveBeenCalled();
  expect(cardOf('Telegram')).toHaveAttribute('id', 'card-telegram');
  expect(cardOf('Telegram')).toHaveAttribute('data-highlight', 'true');
});

test('MQTT card labels the counters "ตั้งแต่เปิดระบบ (time)"', async () => {
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(within(cardOf('MQTT')).getByText(/ตั้งแต่เปิดระบบ \(3 พ\.ย\. 2569 10:00\)/)).toBeInTheDocument();
});

test('Telegram card: last successful send, last error with a short reason, warning level when the last attempt failed', async () => {
  status.notifier = { pending: 2, tokenConfigured: true, chatConfigured: true, lastSentAt: Date.now() - 5 * 60_000, lastError: { at: Date.now() - 60_000, reason: 'http_502' } };
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  const card = cardOf('Telegram');
  expect(card).toHaveAttribute('data-level', 'warning');
  expect(within(card).getByText(/ส่งสำเร็จล่าสุด/)).toHaveTextContent('5 นาทีที่แล้ว');
  expect(within(card).getByText(/ผิดพลาดล่าสุด/)).toHaveTextContent('เซิร์ฟเวอร์ Telegram ขัดข้อง (502)');
  expect(screen.getByTestId('system-summary')).not.toHaveTextContent('ต้องตรวจสอบ'); // a warning is not a real problem
});

test('Telegram card: healthy shows the last send and no error line; never sent says so', async () => {
  status.notifier = { pending: 0, tokenConfigured: true, chatConfigured: true, lastSentAt: null, lastError: null };
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  const card = cardOf('Telegram');
  expect(card).toHaveAttribute('data-level', 'ok');
  expect(within(card).getByText(/ส่งสำเร็จล่าสุด/)).toHaveTextContent('ยังไม่เคยส่ง');
  expect(within(card).queryByText(/ผิดพลาดล่าสุด/)).not.toBeInTheDocument();
});

test('Backup card after a restart shows the existing backup with relative time and the kept-file count', async () => {
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  const card = cardOf('Backup และ snapshot');
  expect(card).toHaveAttribute('data-level', 'ok');
  expect(within(card).getByText(/Backup ล่าสุด/)).toHaveTextContent(/\(1 ชั่วโมงที่แล้ว\)/);
  expect(card).toHaveTextContent('เก็บไว้ 5 ไฟล์');
  expect(card).not.toHaveTextContent('ยังไม่มี');
});

test('Backup card: yellow does not count in the banner, red does and a failed run shows its reason', async () => {
  status.backup = { lastFile: 'b', lastAt: Date.now() - 30 * 3600_000, count: 2, error: null, running: false, level: 'warning' };
  status.notifier.tokenConfigured = true;
  const first = renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(cardOf('Backup และ snapshot')).toHaveAttribute('data-level', 'warning');
  expect(screen.getByTestId('system-summary')).not.toHaveTextContent('ต้องตรวจสอบ');
  expect(screen.getByTestId('system-summary')).toHaveTextContent('ควรจับตา');
  first.unmount();
  status.backup = { lastFile: 'b', lastAt: Date.now() - 3600_000, count: 2, error: { at: Date.now() - 60_000, message: 'disk full' }, running: false, level: 'error' };
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  const card = cardOf('Backup และ snapshot');
  expect(card).toHaveAttribute('data-level', 'error');
  expect(card).toHaveTextContent('Backup ล้มเหลวล่าสุด');
  expect(card).toHaveTextContent('disk full');
  expect(screen.getByTestId('system-summary')).toHaveTextContent('ต้องตรวจสอบ 1 ส่วน: Backup และ snapshot');
});

test('Backup card with no backup at all says "ยังไม่มี"', async () => {
  status.backup = { lastFile: null, lastAt: null, count: 0, error: null, running: false, level: 'warning' };
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(within(cardOf('Backup และ snapshot')).getByText(/Backup ล่าสุด/)).toHaveTextContent('ยังไม่มี');
});

test('admin "Backup ตอนนี้" POSTs and is disabled while running; staff do not get the button', async () => {
  const user = userEvent.setup();
  let release;
  fetch.mockImplementation(async (url, init = {}) => {
    if (init.method === 'POST') { await new Promise((r) => { release = r; }); return res(200, { backup: status.backup }); }
    return res(200, status);
  });
  const first = renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  const card = cardOf('Backup และ snapshot');
  await user.click(within(card).getByRole('button', { name: 'Backup ตอนนี้' }));
  await waitFor(() => expect(fetch.mock.calls.some(([u, i]) => u === '/api/system/backup' && i?.method === 'POST')).toBe(true));
  expect(within(card).getByRole('button', { name: /กำลัง Backup/ })).toBeDisabled();
  release();
  await waitFor(() => expect(within(card).getByRole('button', { name: 'Backup ตอนนี้' })).toBeEnabled());
  first.unmount();
  role = 'staff';
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(within(cardOf('Backup และ snapshot')).queryByRole('button')).not.toBeInTheDocument();
});

test('AuditPage names the weekly-hours change in Thai', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.startsWith('/api/audit')) return res(200, { entries: [{ id: 1, at: Date.now(), user_id: null, ip: null, action: 'devices.room.hours', detail: { id: 1, weekdays: [1, 6] } }] });
    return res(200, {});
  }));
  render(<AuditPage />);
  expect(await screen.findByText('แก้ไขเวลาเปิด-ปิดศูนย์')).toBeInTheDocument();
});

test('AuditPage names the backup actions in Thai', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.startsWith('/api/audit')) return res(200, { entries: [
      { id: 2, at: Date.now(), user_id: null, ip: null, action: 'system.backup_failed', detail: { message: 'disk full' } },
      { id: 1, at: Date.now(), user_id: null, ip: null, action: 'system.backup', detail: { file: 'itsc-1.sqlite' } },
    ] });
    return res(200, {});
  }));
  render(<AuditPage />);
  expect(await screen.findByText('สั่ง Backup ตอนนี้')).toBeInTheDocument();
  expect(within(screen.getByRole('table')).getByText('สั่ง Backup ตอนนี้ — ไม่สำเร็จ')).toBeInTheDocument();
});

test('AuditPage: the action code is a tooltip when there is a Thai label (not repeated under every row), and the user is not repeated when the display name equals the username', async () => {
  fetch.mockImplementation(async () => res(200, { entries: [
    { id: 6, at: Date.now(), user_id: 1, username: 'e2e_admin', display_name: 'e2e_admin', ip: null, action: 'auth.login_success', detail: null },
    { id: 7, at: Date.now(), user_id: 1, username: 'x', display_name: 'ผู้ดูแล', ip: null, action: 'some.unknown_action', detail: null },
  ] }));
  render(<AuditPage />);
  expect(await screen.findByText('เข้าสู่ระบบ')).toBeInTheDocument();
  expect(screen.queryByText('auth.login_success')).not.toBeInTheDocument();
  expect(within(screen.getByRole('table')).getByTitle('auth.login_success')).toBeInTheDocument();
  expect(screen.getByText('e2e_admin')).toBeInTheDocument();
  expect(screen.queryByText('e2e_admin (e2e_admin)')).not.toBeInTheDocument();
  expect(screen.getByText('some.unknown_action')).toBeInTheDocument(); // no label → the code is all there is
  expect(screen.getByText('ผู้ดูแล (x)')).toBeInTheDocument();
});

test('page-level รีเฟรช uses the shared secondary button style (same as รีเฟรช on Gateway)', async () => {
  const { btnSecondary } = await import('../../components/buttons.js');
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(screen.getByRole('button', { name: 'รีเฟรช' })).toHaveClass(...btnSecondary.split(' '));
});

test('the gateway card links a gateway name to its own page for an admin; staff see plain text', async () => {
  const first = renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(screen.getByRole('link', { name: 'sim_gw' })).toHaveAttribute('href', '/admin/gateways/1');
  first.unmount();
  role = 'staff';
  renderPage();
  await screen.findByText('MQTT', { selector: 'h2' });
  expect(screen.getByText('sim_gw')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'sim_gw' })).toBeNull();
});
