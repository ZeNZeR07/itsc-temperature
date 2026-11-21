import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SensorsPage from './SensorsPage.jsx';
import SensorDetailPage from './SensorDetailPage.jsx';
import RoomsPage from './RoomsPage.jsx';
import CentrePage from './CentrePage.jsx';
import RulesPage from './RulesPage.jsx';
import AuditPage from './AuditPage.jsx';

// Staff see every จัดการ page read-only (decision 2026-11-04): no edit/save/add/delete controls, inputs disabled
// or shown as text. The server answers 403 to staff on every write; this checks the UI does not offer them.
let role;
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'ทดสอบ', role } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const WEEK = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' }));
const ROOM = { id: 1, name: 'ITSC Corner Co-Working', site: 'TLIC ชั้น 1', width_m: 23.88, depth_m: 6.31, height_m: 3.2, hours: WEEK };
const NEW = { id: 1, mac: 'a4c1384167e1', name: 'MI_A4C1384167E1', room_id: null, state: 'unassigned', x_m: null, y_m: null, offset_c: 0, registered: 0 };
const IGNORED = { id: 7, mac: 'a4c138000007', name: 'MI_A4C138000007', room_id: null, state: 'disabled', x_m: null, y_m: null, offset_c: 0, registered: 1 };
const MINE = [
  { id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3, offset_c: -0.3, calibrated_at: 1_700_000_000_000, registered: 1 },
  { id: 3, mac: 'a4c138000003', name: 'มุมห้อง', room_id: 1, state: 'disabled', x_m: 18, y_m: 3, offset_c: 0, registered: 1 },
];
const RULES = [
  { rule_key: 'temp_out_of_range', enabled: 1, params: { consecutive_min: 3 }, repeat_max: 0, repeat_interval_min: 30 },
  { rule_key: 'low_battery', enabled: 0, params: { below_pct: 20, clear_pct: 25 }, repeat_max: 2, repeat_interval_min: 60 },
];
const calls = [];
let auditEntries;
let sensorsMine;

beforeEach(() => {
  role = 'staff';
  calls.length = 0;
  auditEntries = [];
  sensorsMine = MINE;
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method });
    const key = `${method} ${url}`;
    if (key === 'GET /api/rooms') return res(200, { rooms: [ROOM] });
    if (key === 'GET /api/rooms/1') return res(200, { room: ROOM });
    if (key === 'GET /api/sensors') return res(200, { sensors: [NEW, ...sensorsMine] });
    if (key === 'GET /api/sensors?roomId=1') return res(200, { sensors: sensorsMine });
    if (url.startsWith('/api/audit')) return res(200, { entries: auditEntries });
    if (key === 'GET /api/sensors?state=unassigned') return res(200, { sensors: [NEW] });
    if (key === 'GET /api/sensors?state=disabled') return res(200, { sensors: [IGNORED, MINE[1]] });
    if (key === 'GET /api/readings/latest') return res(200, { sensors: [{ sensorId: 2, temp: 25.1, ts: Date.now(), online: true, battery: 80, rssi: -60 }] });
    if (key === 'GET /api/rooms/1/ac-units') return res(200, { acUnits: [{ id: 1, room_id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 2.985, y_m: 3.155, active: 1 }] });
    if (key === 'GET /api/rules') return res(200, { rules: RULES });
    if (key === 'GET /api/settings/public') return res(200, { temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/sensors/2/raw')) return res(200, { hours: 1, rows: [{ ts: Date.now(), temp_raw: 25.4, temp: 25.1, humidity: 55, battery: 80, rssi: -60 }] });
    if (url.startsWith('/api/calibration/sessions?sensorId=2')) return res(200, { sessions: [{ id: 1, sensor_id: 2, started_at: Date.now(), status: 'applied', result_offset: -0.3, result_error: 0.3 }] });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const writes = () => calls.filter((c) => c.method !== 'GET');
const noButton = (re) => expect(screen.queryByRole('button', { name: re })).not.toBeInTheDocument();
const allDisabled = (root) => {
  for (const el of root.querySelectorAll('input, select, textarea')) expect(el).toBeDisabled();
};

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/sensors" element={<SensorsPage />} />
        <Route path="/admin/sensors/:id" element={<SensorDetailPage />} />
        <Route path="/admin/rooms" element={<RoomsPage />} />
        <Route path="/admin/rooms/:id" element={<CentrePage />} />
        <Route path="/admin/rules" element={<RulesPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

test('staff: sensors list has no add form and no "เพิ่มเข้าระบบ" buttons, but still lists sensors', async () => {
  renderAt('/admin/sensors');
  expect(await screen.findByText('โต๊ะกลาง')).toBeInTheDocument();
  expect(screen.queryByRole('form', { name: 'เพิ่มเซนเซอร์' })).not.toBeInTheDocument();
  noButton(/เพิ่มเข้าระบบ/);
  noButton(/บันทึกเซนเซอร์/);
  expect(screen.getByRole('link', { name: 'โต๊ะกลาง' })).toBeInTheDocument();
  // staff have no buttons, so the heard-sensor box gives them no instructions
  const found = screen.getByRole('region', { name: 'พบเซนเซอร์ใหม่' });
  expect(within(found).queryByText(/กด “เพิ่มเข้าระบบ”|ปิดใช้ชั่วคราว/)).not.toBeInTheDocument();
  expect(within(found).getByText('a4:c1:38:41:67:e1')).toBeInTheDocument();
});

test('admin still gets the add form on the sensors list', async () => {
  role = 'admin';
  renderAt('/admin/sensors');
  expect(await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' })).toBeInTheDocument();
});

test('staff: sensor info tab is text only (no save, no disable, no inputs)', async () => {
  renderAt('/admin/sensors/2');
  expect(await screen.findByRole('heading', { name: 'โต๊ะกลาง' })).toBeInTheDocument();
  noButton(/^บันทึก$/);
  noButton(/ปิดใช้ชั่วคราว|เปิดใช้|ลบเซนเซอร์/);
  expect(screen.queryByRole('link', { name: 'วางบนผัง' })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  expect(screen.getByText('a4:c1:38:ea:79:53')).toBeInTheDocument();
});

test('staff: raw data tab works (read only)', async () => {
  renderAt('/admin/sensors/2?tab=raw');
  expect(await screen.findByText('ค่าดิบ (°C)')).toBeInTheDocument();
  expect(calls.some((c) => c.url.startsWith('/api/sensors/2/raw'))).toBe(true);
});

test('staff: calibration tab shows history but no wizard and no start/apply buttons', async () => {
  renderAt('/admin/sensors/2?tab=calibration');
  expect(await screen.findByText('ประวัติการสอบเทียบ')).toBeInTheDocument();
  expect(await screen.findByText('นำไปใช้แล้ว')).toBeInTheDocument();
  noButton(/เริ่ม|นำไปใช้|ยกเลิก|บันทึกค่า/);
  expect(screen.queryByText(/ขั้นที่|ใส่ค่าจากเครื่องวัด/)).not.toBeInTheDocument();
  expect(writes()).toEqual([]);
});

test('staff: calibration tab states the current offset in plain Thai (same wording as the calibration page)', async () => {
  renderAt('/admin/sensors/2?tab=calibration');
  const now = await screen.findByTestId('offset-now');
  expect(now).toHaveTextContent('offset ปัจจุบัน: -0.30 °C');
  expect(now).toHaveTextContent('ระบบจะลบ 0.30 °C ให้ทุกค่าใหม่ของเซนเซอร์');
  noButton(/คืนค่าเป็นข้อมูลดิบ/);
});

test('staff: calibration tab of an uncalibrated sensor says it uses the raw reading', async () => {
  sensorsMine = [{ ...MINE[0], offset_c: 0, calibrated_at: null }, ...MINE.slice(1)];
  renderAt('/admin/sensors/2?tab=calibration');
  expect(await screen.findByTestId('offset-now')).toHaveTextContent('offset ปัจจุบัน: 0.00 °C');
  expect(screen.getByTestId('offset-now')).toHaveTextContent('ระบบจะไม่ปรับค่าของเซนเซอร์');
});

test('staff: centre list has no "เพิ่มศูนย์ใหม่" button', async () => {
  renderAt('/admin/rooms');
  expect(await screen.findByText('ITSC Corner Co-Working')).toBeInTheDocument();
  noButton(/เพิ่มศูนย์ใหม่/);
  expect(screen.getByRole('link', { name: 'ตั้งค่า ITSC Corner Co-Working' })).toBeInTheDocument();
});

test('admin still gets "เพิ่มศูนย์ใหม่" on the centre list', async () => {
  role = 'admin';
  renderAt('/admin/rooms');
  expect(await screen.findByRole('button', { name: 'เพิ่มศูนย์ใหม่' })).toBeInTheDocument();
});

test('staff: centre page shows info, hours, AC and sensors with no edit controls', async () => {
  renderAt('/admin/rooms/1');
  expect(await screen.findByRole('heading', { name: 'ITSC Corner Co-Working' })).toBeInTheDocument();
  expect(await screen.findByText('AC-1')).toBeInTheDocument();
  expect(await screen.findByText('โต๊ะกลาง')).toBeInTheDocument();
  expect(screen.queryByRole('form', { name: 'ข้อมูลทั่วไปของศูนย์' })).not.toBeInTheDocument();
  expect(screen.queryByRole('form', { name: 'เพิ่มแอร์' })).not.toBeInTheDocument();
  noButton(/บันทึก/);
  noButton(/^แก้ไข|ปิดใช้|เปิดใช้|ย้ายออก|เพิ่มเข้า|ลบเซนเซอร์|คัดลอก|เพิ่มแอร์/);
  expect(screen.queryByRole('link', { name: 'แก้ไขผัง' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'ดูผัง' })).toBeInTheDocument();
  // weekly hours stay visible but cannot be changed
  const hours = screen.getByRole('table', { name: 'เวลาเปิด-ปิดแต่ละวัน' });
  expect(within(hours).queryAllByRole('textbox')).toHaveLength(0);
  expect(within(hours).queryAllByRole('checkbox')).toHaveLength(0);
  const monday = within(hours).getByRole('row', { name: /จันทร์/ });
  expect(monday).toHaveTextContent(/\d{2}:\d{2}\s*–\s*\d{2}:\d{2}/);
  expect(within(hours).getByRole('row', { name: /อาทิตย์/ })).toHaveTextContent('ปิด');
  allDisabled(document.body);
});

test('admin still gets the edit controls on the centre page', async () => {
  role = 'admin';
  renderAt('/admin/rooms/1');
  expect(await screen.findByRole('button', { name: 'บันทึกข้อมูลศูนย์' })).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'บันทึกเวลาเปิด-ปิด' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'แก้ไขผัง' })).toBeInTheDocument();
});

test('staff: rules page shows rules with disabled inputs and no save button', async () => {
  const { container } = renderAt('/admin/rules');
  expect(await screen.findByText('อุณหภูมินอกเกณฑ์')).toBeInTheDocument();
  expect(screen.getByText('แบตเตอรี่เซนเซอร์ใกล้หมด')).toBeInTheDocument();
  noButton(/^บันทึก$/);
  noButton(/บันทึกเกณฑ์อุณหภูมิ/);
  const thresholds = await screen.findByTestId('thresholds-card');
  expect(thresholds).toHaveTextContent('18.0–26.0 °C');
  allDisabled(container);
  expect(writes()).toEqual([]);
});

test('admin still edits rules', async () => {
  role = 'admin';
  renderAt('/admin/rules');
  // same save-button pattern as the centre page: always there for admin (secondary), primary once edited; staff cannot edit
  const card = (await screen.findAllByTestId('rule-card'))[0];
  expect(within(card).getByRole('button', { name: 'บันทึก' }).className).not.toMatch(/bg-sky-600/);
  const input = within(card).getAllByRole('spinbutton')[0];
  expect(input).toBeEnabled();
  await userEvent.setup().type(input, '1');
  expect(within(card).getByRole('button', { name: 'บันทึก' }).className).toMatch(/bg-sky-600/);
});

test('staff: audit log shows user names from the entries and never asks for the users list (admin only)', async () => {
  auditEntries = [{ id: 1, at: Date.now(), user_id: 5, username: 'somchai', display_name: 'สมชาย', ip: null, action: 'rules.update', detail: null }];
  render(<AuditPage />);
  expect(await screen.findByText('สมชาย (somchai)')).toBeInTheDocument();
  expect(calls.some((c) => c.url.startsWith('/api/audit'))).toBe(true);
  expect(calls.some((c) => c.url === '/api/users')).toBe(false);
});

test('staff: empty centre sensor list does not tell staff to add sensors', async () => {
  sensorsMine = [];
  renderAt('/admin/rooms/1');
  expect(await screen.findByText('ยังไม่มีเซนเซอร์ในศูนย์นี้')).toBeInTheDocument();
  expect(screen.getByText('ผู้ดูแลระบบเป็นผู้เพิ่มเซนเซอร์')).toBeInTheDocument();
  expect(screen.queryByText(/เพิ่มจากรายการ/)).not.toBeInTheDocument();
  expect(screen.queryByText(/เพิ่มเข้าศูนย์นี้ หรือเปิดใช้/)).not.toBeInTheDocument();
});

test('admin: empty centre sensor list still points to the unbound list', async () => {
  role = 'admin';
  sensorsMine = [];
  renderAt('/admin/rooms/1');
  expect(await screen.findByText(/เพิ่มจากรายการ/)).toBeInTheDocument();
  expect(screen.getByText(/เพิ่มเข้าศูนย์นี้ หรือเปิดใช้/)).toBeInTheDocument();
});
