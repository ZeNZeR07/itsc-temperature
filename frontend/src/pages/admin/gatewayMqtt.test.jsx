import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SystemPage from './SystemPage.jsx';
import SensorDetailPage from './SensorDetailPage.jsx';

vi.mock('../../hooks/useSocket.js', () => ({
  useSocket: () => {},
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: () => {},
}));

let role;
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'ทดสอบ', role } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let status;
let sensorGateways;
const SECRET = 'Zx9-secret-password_AbC123';
const SENSOR = { id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3, offset_c: 0, registered: 1 };

beforeEach(() => {
  role = 'admin';
  calls.length = 0;
  sensorGateways = [
    { gatewayId: 1, topic: 'esp32_lab1', name: 'ห้องแล็บ 1', rssi: -82, lastSeen: Date.now() - 5000, used: false },
    { gatewayId: 2, topic: 'esp32_lab2', name: 'esp32_lab2', rssi: -61, lastSeen: Date.now() - 4000, used: true },
  ];
  status = {
    mqtt: { connected: true, lastMessageAt: Date.now(), received: 1, rejected: 0, invalid: 0 },
    gateways: [
      { id: 1, topic: 'esp32_lab1', name: 'ห้องแล็บ 1', online: 1, last_seen: Date.now(), mqtt: { hasPassword: false, setAt: null } },
      { id: 2, topic: 'esp32_lab2', name: 'esp32_lab2', online: 1, last_seen: Date.now(), mqtt: { hasPassword: true, setAt: Date.UTC(2026, 10, 3, 3, 0) } },
    ],
    retiredGateways: [],
    db: { sizeBytes: 1024, rawRows: 1, m1Rows: 1 },
    storage: { pendingWrites: 0 },
    notifier: { pending: 0, tokenConfigured: true, chatConfigured: true },
    backup: { lastFile: 'b', lastAt: Date.now() },
    snapshots: { count: 1 },
    uptimeS: 100,
    version: '0.1.0',
  };
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const key = `${method} ${url}`;
    if (key === 'GET /api/system/status') return res(200, status);
    if (key === 'GET /api/sensors') return res(200, { sensors: [SENSOR] });
    if (key === 'GET /api/rooms') return res(200, { rooms: [{ id: 1, name: 'Co-Working' }] });
    if (key === 'GET /api/sensors/2/gateways') return res(200, { gateways: sensorGateways });
    if (method === 'POST' && /\/api\/gateways\/\d+\/mqtt-password$/.test(url)) {
      return res(200, { username: url.includes('/1/') ? 'esp32_lab1' : 'esp32_lab2', password: SECRET, setAt: Date.now() });
    }
    if (key === 'POST /api/gateways') return res(201, { gateway: { id: 3, topic: body.topic, name: body.topic } });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const writes = () => calls.filter((c) => c.method !== 'GET');
const renderSystem = () => render(<MemoryRouter initialEntries={['/admin/system']}><Routes><Route path="/admin/system" element={<SystemPage />} /></Routes></MemoryRouter>);

test('gateway card shows whether each gateway has an MQTT password', async () => {
  renderSystem();
  const card = (await screen.findByText('Gateway')).closest('[data-testid="status-card"]');
  const r1 = within(card).getByRole('button', { name: 'สร้างรหัสผ่าน MQTT esp32_lab1' }).closest('tr');
  const r2 = within(card).getByRole('button', { name: 'สร้างรหัสผ่านใหม่ esp32_lab2' }).closest('tr');
  expect(r1).toHaveTextContent('ยังไม่ตั้งรหัสผ่าน MQTT');
  expect(r2).toHaveTextContent('ตั้งรหัสผ่าน MQTT แล้ว');
  expect(within(r1).getByRole('button', { name: 'สร้างรหัสผ่าน MQTT esp32_lab1' })).toBeInTheDocument();
  expect(within(r2).getByRole('button', { name: 'สร้างรหัสผ่านใหม่ esp32_lab2' })).toBeInTheDocument();
});

test('admin creates an MQTT password: shown once with a copy button, gone after closing; nothing else is stored in the page', async () => {
  const user = userEvent.setup();
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  renderSystem();
  const card = (await screen.findByText('Gateway')).closest('[data-testid="status-card"]');
  await user.click(within(card).getByRole('button', { name: 'สร้างรหัสผ่าน MQTT esp32_lab1' }));
  await waitFor(() => expect(writes()[0]).toMatchObject({ url: '/api/gateways/1/mqtt-password', method: 'POST' }));
  const panel = await screen.findByTestId('mqtt-secret');
  expect(panel).toHaveTextContent('esp32_lab1');
  expect(panel).toHaveTextContent(SECRET);
  expect(panel).toHaveTextContent('แสดงครั้งเดียว');
  await user.click(within(panel).getByRole('button', { name: 'คัดลอกรหัสผ่าน' }));
  expect(writeText).toHaveBeenCalledWith(SECRET);
  await user.click(within(panel).getByRole('button', { name: 'ปิด' }));
  expect(screen.queryByTestId('mqtt-secret')).not.toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(SECRET);
});

test('regenerating asks first (the old password stops working); cancel does nothing', async () => {
  const user = userEvent.setup();
  renderSystem();
  const card = (await screen.findByText('Gateway')).closest('[data-testid="status-card"]');
  await user.click(within(card).getByRole('button', { name: 'สร้างรหัสผ่านใหม่ esp32_lab2' }));
  const dlg = screen.getByRole('dialog');
  expect(dlg).toHaveTextContent('รหัสผ่านเดิมจะใช้ไม่ได้');
  await user.click(within(dlg).getByRole('button', { name: 'ยกเลิก' }));
  expect(writes()).toHaveLength(0);
  await user.click(within(card).getByRole('button', { name: 'สร้างรหัสผ่านใหม่ esp32_lab2' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'สร้างรหัสผ่านใหม่' }));
  await waitFor(() => expect(writes()[0]).toMatchObject({ url: '/api/gateways/2/mqtt-password', method: 'POST' }));
  expect(await screen.findByTestId('mqtt-secret')).toHaveTextContent(SECRET);
});

test('admin adds a gateway before it is installed', async () => {
  const user = userEvent.setup();
  renderSystem();
  const card = (await screen.findByText('Gateway')).closest('[data-testid="status-card"]');
  await user.click(within(card).getByRole('button', { name: 'เพิ่ม gateway' }));
  await user.type(within(card).getByLabelText('Topic ของ gateway'), 'esp32_new');
  await user.click(within(card).getByRole('button', { name: 'เพิ่ม' }));
  await waitFor(() => expect(writes()[0]).toMatchObject({ url: '/api/gateways', method: 'POST', body: { topic: 'esp32_new' } }));
});

test('add gateway rejects a topic with spaces or Thai characters before calling the server', async () => {
  const user = userEvent.setup();
  renderSystem();
  const card = (await screen.findByText('Gateway')).closest('[data-testid="status-card"]');
  await user.click(within(card).getByRole('button', { name: 'เพิ่ม gateway' }));
  await user.type(within(card).getByLabelText('Topic ของ gateway'), 'ห้อง 1');
  await user.click(within(card).getByRole('button', { name: 'เพิ่ม' }));
  expect(await within(card).findByText(/ตัวอักษรอังกฤษ/)).toBeInTheDocument();
  expect(writes()).toHaveLength(0);
});

test('staff see the password status but no buttons to add or generate', async () => {
  role = 'staff';
  renderSystem();
  const card = (await screen.findByText('Gateway')).closest('[data-testid="status-card"]');
  expect(within(card).getByText('ตั้งรหัสผ่าน MQTT แล้ว')).toBeInTheDocument();
  expect(within(card).getByText('ยังไม่ตั้งรหัสผ่าน MQTT')).toBeInTheDocument();
  expect(within(card).queryByRole('button', { name: /รหัสผ่าน|เพิ่ม gateway/ })).not.toBeInTheDocument();
});

test('sensor detail lists the gateways that hear the sensor with RSSI and marks the one in use', async () => {
  render(<MemoryRouter initialEntries={['/admin/sensors/2']}><Routes><Route path="/admin/sensors/:id" element={<SensorDetailPage />} /></Routes></MemoryRouter>);
  const box = await screen.findByRole('region', { name: 'Gateway ที่ได้ยินเซนเซอร์นี้' });
  const rows = await within(box).findAllByRole('row');
  expect(rows).toHaveLength(3); // header + 2
  expect(within(box).getByText('esp32_lab2').closest('tr')).toHaveTextContent('-61 dBm');
  expect(within(box).getByText('esp32_lab2').closest('tr')).toHaveTextContent('gateway หลัก');
  expect(within(box).getByText('ห้องแล็บ 1').closest('tr')).toHaveTextContent('-82 dBm');
  expect(within(box).getByText('ห้องแล็บ 1').closest('tr')).not.toHaveTextContent('gateway หลัก');
});

test('sensor detail gateway table matches the system page: stacked on phones, last heard with relative time', async () => {
  render(<MemoryRouter initialEntries={['/admin/sensors/2']}><Routes><Route path="/admin/sensors/:id" element={<SensorDetailPage />} /></Routes></MemoryRouter>);
  const box = await screen.findByRole('region', { name: 'Gateway ที่ได้ยินเซนเซอร์นี้' });
  const table = await within(box).findByRole('table');
  expect(table).toHaveClass('data-table', 'table-stack');
  const row = within(box).getByText('esp32_lab2').closest('tr');
  expect(row.querySelector('[data-label="สัญญาณ"]')).toHaveTextContent('-61 dBm');
  expect(row.querySelector('[data-label="ได้ยินล่าสุด"]')).toHaveTextContent(/\((เมื่อสักครู่|\d+ (นาที|ชั่วโมง|วัน)ที่แล้ว)\)/);
});

test('sensor detail says so when no gateway has heard the sensor yet', async () => {
  sensorGateways = [];
  render(<MemoryRouter initialEntries={['/admin/sensors/2']}><Routes><Route path="/admin/sensors/:id" element={<SensorDetailPage />} /></Routes></MemoryRouter>);
  const box = await screen.findByRole('region', { name: 'Gateway ที่ได้ยินเซนเซอร์นี้' });
  expect(await within(box).findByText(/ยังไม่มี gateway ได้ยินเซนเซอร์นี้/)).toBeInTheDocument();
});
