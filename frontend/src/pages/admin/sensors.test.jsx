import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import SensorsPage from './SensorsPage.jsx';
import SensorDetailPage from './SensorDetailPage.jsx';
import { CalibrationRedirect } from '../../App.jsx';

// these pages are the admin view; read-only staff behaviour is covered in readOnly.test.jsx
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role: 'admin' } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let overrides;
const ROOMS = [{ id: 1, name: 'Co-Working' }, { id: 2, name: 'ห้องสมุด' }];
const HEARD = { id: 5, mac: 'a4c138aaaaaa', name: 'MI_A4C138AAAAAA', room_id: null, state: 'unassigned', offset_c: 0, registered: 0 };
const S2 = { id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3, offset_c: -0.3, calibrated_at: 1_700_000_000_000, registered: 1 };
const S3 = { id: 3, mac: 'a4c138000003', name: 'ห้องสมุด-1', room_id: 2, state: 'active', x_m: null, y_m: null, offset_c: 0, calibrated_at: null, registered: 1 };
// added by an admin but not installed in any centre yet
const SPARE = { id: 6, mac: 'a4c138000006', name: 'ตัวสำรอง', room_id: null, state: 'unassigned', offset_c: 0, calibrated_at: null, registered: 1 };
// calibrated, and the right offset happened to be exactly 0
const S7 = { id: 7, mac: 'a4c138000007', name: 'ตรงเป๊ะ', room_id: 1, state: 'active', x_m: 1, y_m: 1, offset_c: 0, calibrated_at: 1_700_000_000_000, registered: 1 };
const S8 = { id: 8, mac: 'a4c138000008', name: 'ปิดไว้', room_id: 1, state: 'disabled', x_m: null, y_m: null, offset_c: 0, calibrated_at: null, registered: 1 };

beforeEach(() => {
  calls.length = 0;
  overrides = {};
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    if (key === 'GET /api/sensors') return res(200, { sensors: [HEARD, S2, S3, SPARE, S7, S8] });
    if (key === 'GET /api/rooms') return res(200, { rooms: ROOMS });
    if (key === 'GET /api/readings/latest') return res(200, { sensors: [{ sensorId: 2, temp: 25.1, ts: Date.now(), online: true, battery: 80, rssi: -60 }] });
    if (key === 'POST /api/sensors') return res(201, { sensor: { id: 9, mac: body.mac, name: body.name, room_id: body.roomId, state: body.roomId ? 'active' : 'unassigned', offset_c: 0 } });
    if (url.startsWith('/api/sensors/2/raw')) return res(200, { hours: 1, rows: [{ ts: Date.now(), temp_raw: 25.4, temp: 25.1, humidity: 55, battery: 80, rssi: -60 }] });
    if (url.startsWith('/api/calibration/sessions?sensorId=2')) return res(200, { sessions: [{ id: 1, sensor_id: 2, started_at: Date.now(), status: 'applied', result_offset: -0.3, result_error: 0.3 }] });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}
const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/admin/sensors" element={<SensorsPage />} />
      <Route path="/admin/sensors/:id" element={<SensorDetailPage />} />
      <Route path="/calibration" element={<CalibrationRedirect />} />
    </Routes>
    <Where />
  </MemoryRouter>,
);

test('lists sensors across centres with formatted MAC, centre, calibration state; filter by centre', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  const row = (await screen.findByText('โต๊ะกลาง')).closest('tr');
  expect(within(row).getByText('a4:c1:38:ea:79:53')).toBeInTheDocument();
  expect(within(row).getByText('Co-Working')).toBeInTheDocument();
  expect(within(row).getByText('ออนไลน์')).toBeInTheDocument();
  expect(within(row).getByText('offset -0.30 °C')).toBeInTheDocument();
  // not calibrated: no "ยังไม่สอบเทียบ" repeated on every row, just a dash
  const lib = screen.getByText('ห้องสมุด-1').closest('tr');
  expect(within(lib).queryByText('ยังไม่สอบเทียบ')).not.toBeInTheDocument();
  expect(within(lib).getByTestId('calibration-cell')).toHaveTextContent('-');
  await user.selectOptions(screen.getByLabelText('กรองตามศูนย์'), '2');
  expect(screen.queryByText('โต๊ะกลาง')).not.toBeInTheDocument();
  expect(screen.getByText('ห้องสมุด-1')).toBeInTheDocument();
});

test('a registered sensor without a centre stays in the main list (not under พบเซนเซอร์ใหม่); offset 0 after calibration still counts as calibrated', async () => {
  renderAt('/admin/sensors');
  const spare = (await screen.findByText('ตัวสำรอง')).closest('tr');
  expect(within(spare).getByText('ยังไม่ติดตั้ง')).toBeInTheDocument();
  const found = screen.getByRole('region', { name: 'พบเซนเซอร์ใหม่' });
  expect(within(found).queryByText('a4:c1:38:00:00:06')).not.toBeInTheDocument();
  expect(within(found).getByText('a4:c1:38:aa:aa:aa')).toBeInTheDocument();
  expect(within(screen.getByText('ตรงเป๊ะ').closest('tr')).getByText(/offset 0.00 °C/)).toBeInTheDocument();
});

test('duplicate MAC of a disabled sensor explains how to turn it back on', async () => {
  const user = userEvent.setup();
  overrides['POST /api/sensors'] = res(409, { error: 'mac_taken', sensorId: 8, state: 'disabled' });
  renderAt('/admin/sensors');
  const form = await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'x');
  await user.type(within(form).getByLabelText('MAC'), 'a4c138000008');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  expect(await within(form).findByText(/ปิดใช้ชั่วคราวอยู่/)).toBeInTheDocument();
  expect(within(form).getByRole('link', { name: 'ไปเปิดใช้' })).toHaveAttribute('href', '/admin/sensors/8');
});

test('add by name + MAC + centre, validates MAC, then offers calibrate now or skip', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  const form = await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'หน้าต่าง');
  await user.type(within(form).getByLabelText('MAC'), 'zz');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  expect(within(form).getByText(/MAC ต้องเป็นเลขฐานสิบหก 12 หลัก/)).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);

  await user.clear(within(form).getByLabelText('MAC'));
  await user.type(within(form).getByLabelText('MAC'), 'A4:C1:38:11:22:33');
  await user.selectOptions(within(form).getByLabelText('ศูนย์'), '1');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'หน้าต่าง', mac: 'a4c138112233', roomId: 1 }));
  expect(await screen.findByText('สอบเทียบตอนนี้หรือไม่?')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'วางบนผัง' })).toHaveAttribute('href', '/floorplan?roomId=1&placeSensor=9');
  await user.click(screen.getByRole('button', { name: 'ข้ามไปก่อน (สอบเทียบภายหลังได้)' }));
  expect(screen.getByRole('form', { name: 'เพิ่มเซนเซอร์' })).toBeInTheDocument();
});

test('"สอบเทียบตอนนี้" goes to the new sensor calibration tab', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  const form = await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'x');
  await user.type(within(form).getByLabelText('MAC'), 'a4c138112233');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  await user.click(await screen.findByRole('button', { name: 'สอบเทียบตอนนี้' }));
  expect(screen.getByTestId('where')).toHaveTextContent('/admin/sensors/9?tab=calibration');
});

test('a sensor the gateway already heard is offered and adopted via PATCH on 409', async () => {
  const user = userEvent.setup();
  overrides['POST /api/sensors'] = res(409, { error: 'mac_taken', sensorId: 5, state: 'unassigned' });
  overrides['PATCH /api/sensors/5'] = res(200, { sensor: { ...HEARD, name: 'ประตู', room_id: 1, state: 'active' } });
  renderAt('/admin/sensors');
  const found = await screen.findByRole('region', { name: 'พบเซนเซอร์ใหม่' });
  await user.click(within(found).getByRole('button', { name: 'เพิ่มเข้าระบบ a4:c1:38:aa:aa:aa' }));
  const form = screen.getByRole('form', { name: 'เพิ่มเซนเซอร์' });
  expect(within(form).getByLabelText('MAC')).toHaveValue('a4:c1:38:aa:aa:aa');
  expect(within(form).getByLabelText('ชื่อเซนเซอร์')).toHaveValue(HEARD.name); // pre-filled with the label, like the centre page
  await user.clear(within(form).getByLabelText('ชื่อเซนเซอร์'));
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'ประตู');
  await user.selectOptions(within(form).getByLabelText('ศูนย์'), '1');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'ประตู', roomId: 1, state: 'active' }));
  expect(await screen.findByText('สอบเทียบตอนนี้หรือไม่?')).toBeInTheDocument();
});

test('duplicate MAC of an existing sensor shows a Thai error with a link', async () => {
  const user = userEvent.setup();
  overrides['POST /api/sensors'] = res(409, { error: 'mac_taken', sensorId: 2, state: 'active' });
  renderAt('/admin/sensors');
  const form = await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'x');
  await user.type(within(form).getByLabelText('MAC'), 'a4c138ea7953');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  expect(await within(form).findByText(/MAC นี้มีอยู่ในระบบแล้ว/)).toBeInTheDocument();
  expect(within(form).getByRole('link', { name: 'ดูเซนเซอร์ตัวนั้น' })).toHaveAttribute('href', '/admin/sensors/2');
});

test('raw tab says when only the newest 2000 rows are shown', async () => {
  overrides['GET /api/sensors/2/raw?hours=1'] = res(200, { hours: 1, truncated: true, rows: [{ ts: 1, temp_raw: 1, temp: 1 }, { ts: 1, temp_raw: 2, temp: 2 }] });
  renderAt('/admin/sensors/2?tab=raw');
  expect(await screen.findByText(/แสดงเฉพาะ 2,000 แถวล่าสุด/)).toBeInTheDocument();
});

test('detail raw tab loads /raw?hours= and shows raw and corrected values', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors/2?tab=raw');
  expect(await screen.findByText('25.40')).toBeInTheDocument();
  expect(screen.getByText('25.10')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('ช่วงเวลา'), '24');
  await waitFor(() => expect(calls.some((c) => c.url === '/api/sensors/2/raw?hours=24')).toBe(true));
});

test('detail calibration tab pre-selects the sensor and shows history', async () => {
  renderAt('/admin/sensors/2?tab=calibration');
  expect(await screen.findByRole('button', { name: 'เริ่มสอบเทียบ' })).toBeEnabled();
  expect(await screen.findByText('นำไปใช้แล้ว')).toBeInTheDocument();
});

test('g2-fix: a switched-off sensor with an offset can still be reset to raw; start is hidden, the history stays', async () => {
  const S9 = { ...S8, id: 9, offset_c: 0.36, calibrated_at: 1_700_000_000_000 };
  overrides['GET /api/sensors'] = res(200, { sensors: [S9] });
  overrides['GET /api/calibration/sessions?sensorId=9'] = res(200, { sessions: [{ id: 4, sensor_id: 9, started_at: Date.now(), status: 'applied', result_offset: 0.36, result_error: -0.36 }] });
  renderAt('/admin/sensors/9?tab=calibration');
  expect(await screen.findByText('offset ปัจจุบัน: +0.36 °C')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'เริ่มสอบเทียบ' })).not.toBeInTheDocument();
  expect(screen.getByText(/ปิดใช้ชั่วคราวอยู่/)).toBeInTheDocument();
  expect(await screen.findByText('นำไปใช้แล้ว')).toBeInTheDocument();
  expect(screen.getByText('+0.36 °C')).toBeInTheDocument();
});

test('g8: an applied round later reset says when and by whom (from the audit); cancelled rounds hide behind a link', async () => {
  const user = userEvent.setup();
  overrides['GET /api/sensors'] = res(200, { sensors: [{ ...S3, id: 2 }] }); // offset 0, calibrated_at null
  overrides['GET /api/calibration/sessions?sensorId=2'] = res(200, { sessions: [
    { id: 3, sensor_id: 2, started_at: 3000, status: 'discarded', result_offset: null, result_error: null, point_count: 0, span_ms: 0, error_swing: null, reset_at: null },
    { id: 2, sensor_id: 2, started_at: 2000, status: 'applied', result_offset: -0.4, result_error: 0.4, started_by_username: 'boss', point_count: 5, span_ms: 25 * 60_000, error_swing: 0.15, reset_at: Date.UTC(2026, 10, 21, 5, 0), reset_by_username: 'boss' },
    { id: 1, sensor_id: 2, started_at: 1000, status: 'applied', result_offset: -0.1, result_error: 0.1, started_by_username: 'boss', point_count: 5, span_ms: 20 * 60_000, error_swing: 0.05, reset_at: null },
  ] });
  renderAt('/admin/sensors/2?tab=calibration');
  expect(await screen.findByText(/ถูกคืนค่าแล้ว .+ โดย boss/)).toBeInTheDocument();
  expect(screen.getAllByText(/ถูกคืนค่าแล้ว/)).toHaveLength(1);
  const table = screen.getByTestId('calibration-history');
  expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['เริ่มเมื่อ', 'ผู้ทำ', 'จุด / ช่วงเวลา', 'offset', 'ค่าแกว่ง', 'ผล']);
  expect(within(table).queryByText('คลาดเคลื่อน')).not.toBeInTheDocument();
  expect(within(table).getByText('5 จุด · 25 นาที')).toBeInTheDocument();
  expect(within(table).getByText('±0.15 °C')).toBeInTheDocument();
  expect(screen.queryByText('ยกเลิก')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'แสดงรอบที่ยกเลิก (1)' }));
  expect(screen.getByText('ยกเลิก')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'ซ่อนรอบที่ยกเลิก' }));
  expect(screen.queryByText('ยกเลิก')).not.toBeInTheDocument();
});

test('g8: an unfinished round is listed as ยังไม่เสร็จ with the points taken so far', async () => {
  overrides['GET /api/sensors'] = res(200, { sensors: [{ ...S3, id: 2 }] });
  overrides['GET /api/calibration/sessions?sensorId=2'] = res(200, { sessions: [
    { id: 5, sensor_id: 2, started_at: 5000, status: 'open', result_offset: null, result_error: null, started_by_username: 'boss', point_count: 2, span_ms: 6 * 60_000, error_swing: 0.1, reset_at: null },
  ] });
  renderAt('/admin/sensors/2?tab=calibration');
  const table = await screen.findByTestId('calibration-history');
  expect(within(table).getByText('ยังไม่เสร็จ')).toBeInTheDocument();
  expect(within(table).getByText('2 จุด · 6 นาที')).toBeInTheDocument();
});

test('detail info tab saves name and centre', async () => {
  const user = userEvent.setup();
  overrides['PATCH /api/sensors/2'] = res(200, { sensor: { ...S2, name: 'โต๊ะกลาง 2', room_id: 2 } });
  renderAt('/admin/sensors/2');
  const name = await screen.findByLabelText('ชื่อเซนเซอร์');
  await user.clear(name);
  await user.type(name, 'โต๊ะกลาง 2');
  await user.selectOptions(screen.getByLabelText('ศูนย์'), '2');
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  // moving to another centre clears the old floor-plan position
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'โต๊ะกลาง 2', roomId: 2, state: 'active', x_m: null, y_m: null }));
});

test('renaming only keeps the floor-plan position', async () => {
  const user = userEvent.setup();
  overrides['PATCH /api/sensors/2'] = res(200, { sensor: { ...S2, name: 'ใหม่' } });
  renderAt('/admin/sensors/2');
  const name = await screen.findByLabelText('ชื่อเซนเซอร์');
  await user.clear(name);
  await user.type(name, 'ใหม่');
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'ใหม่', roomId: 1, state: 'active' }));
});

test('detail save button follows the app-wide pattern: always in place (secondary), primary + "ยังไม่บันทึก" once edited', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors/2');
  const name = await screen.findByLabelText('ชื่อเซนเซอร์');
  const save = screen.getByRole('button', { name: 'บันทึก' });
  expect(save).toBeEnabled();
  expect(save.className).not.toMatch(/bg-sky-600/);
  expect(screen.queryByText('มีการแก้ไขที่ยังไม่บันทึก')).not.toBeInTheDocument();
  // nothing changed: no request, the toast says so
  await user.click(save);
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  await user.type(name, 'x');
  expect(screen.getByRole('button', { name: 'บันทึก' }).className).toMatch(/bg-sky-600/);
  expect(screen.getByText('มีการแก้ไขที่ยังไม่บันทึก')).toBeInTheDocument();
});

test('calibration tab warns and blocks start while the sensor has sent no data yet', async () => {
  renderAt('/admin/sensors/3?tab=calibration');
  expect(await screen.findByText(/ยังไม่ได้รับข้อมูลจากเซนเซอร์นี้/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'เริ่มสอบเทียบ' })).toBeDisabled();
  expect(screen.queryByLabelText('เลือกเซนเซอร์')).not.toBeInTheDocument();
});

test('old /calibration?sensorId= redirects to the detail calibration tab', () => {
  renderAt('/calibration?sensorId=2');
  expect(screen.getByTestId('where')).toHaveTextContent('/admin/sensors/2?tab=calibration');
});

test('list: signal shows a coloured label + dBm, and a low battery gets a warning; thresholds -70 / -80', async () => {
  overrides['GET /api/readings/latest'] = res(200, { sensors: [
    { sensorId: 2, temp: 25.1, ts: Date.now(), online: true, battery: 12, rssi: -65 },
    { sensorId: 3, temp: 24.0, ts: Date.now(), online: true, battery: 80, rssi: -75 },
    { sensorId: 7, temp: 23.0, ts: Date.now(), online: true, battery: 20, rssi: -85 },
  ] });
  renderAt('/admin/sensors');
  const r2 = (await screen.findByText('โต๊ะกลาง')).closest('tr');
  expect(within(r2).getByText('ดี (-65 dBm)')).toHaveAttribute('data-level', 'good');
  expect(within(r2).getByText('12%')).toBeInTheDocument();
  expect(within(r2).getByText('แบตต่ำ')).toBeInTheDocument();
  const r3 = screen.getByText('ห้องสมุด-1').closest('tr');
  expect(within(r3).getByText('พอใช้ (-75 dBm)')).toHaveAttribute('data-level', 'fair');
  expect(within(r3).queryByText('แบตต่ำ')).not.toBeInTheDocument();
  const r7 = screen.getByText('ตรงเป๊ะ').closest('tr');
  expect(within(r7).getByText('อ่อน (-85 dBm)')).toHaveAttribute('data-level', 'weak');
  expect(within(r7).queryByText('แบตต่ำ')).not.toBeInTheDocument(); // exactly 20 % is not low
  // sensors without a reading show a dash, not "undefined dBm"
  expect(within(screen.getByText('ตัวสำรอง').closest('tr')).queryByText(/dBm/)).not.toBeInTheDocument();
});

test('add form: the MAC placeholder is a pattern, never a real sensor MAC', async () => {
  renderAt('/admin/sensors');
  const form = await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' });
  const mac = within(form).getByLabelText('MAC');
  expect(mac).toHaveAttribute('placeholder', 'เช่น A4:C1:38:XX:XX:XX');
});

test('list: header cells are real column headers (MAC, ศูนย์, แบตเตอรี่, สัญญาณ, สอบเทียบ) and rows have no inline help text', async () => {
  renderAt('/admin/sensors');
  await screen.findByText('โต๊ะกลาง');
  const table = screen.getByRole('table');
  for (const h of ['ชื่อ', 'MAC', 'ศูนย์', 'สถานะ', 'ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ', 'สอบเทียบ']) {
    expect(within(table).getByRole('columnheader', { name: h })).toBeInTheDocument();
  }
  expect(table).toHaveClass('data-table', 'table-stack');
  expect(within(table).queryByText(/พักเซนเซอร์|ใช้เมื่อทิ้งไปแล้ว/)).not.toBeInTheDocument();
});

test('detail info tab shows the latest battery (with แบตต่ำ) and signal label, and the same ออนไลน์/ออฟไลน์ status as the list', async () => {
  overrides['GET /api/readings/latest'] = res(200, { sensors: [{ sensorId: 2, temp: 25.1, ts: Date.now(), online: true, battery: 12, rssi: -82 }] });
  renderAt('/admin/sensors/2');
  const info = (await screen.findByText('แบตเตอรี่')).closest('dl');
  expect(within(info).getByText('12%')).toBeInTheDocument();
  expect(within(info).getByText('แบตต่ำ')).toBeInTheDocument();
  expect(within(info).getByText('อ่อน (-82 dBm)')).toHaveAttribute('data-level', 'weak');
  expect(within(info).getByText('ออนไลน์')).toBeInTheDocument();
  expect(within(info).queryByText('ใช้งาน')).not.toBeInTheDocument();
});

test('list: a sensor in no centre that only has the gateway label is shown by its MAC with the label in grey', async () => {
  overrides['GET /api/sensors'] = res(200, { sensors: [{ ...SPARE, id: 11, mac: 'a4c138000011', name: 'MI_C', registered: 1, state: 'disabled' }, S2] });
  renderAt('/admin/sensors');
  const link = await screen.findByRole('link', { name: 'รายละเอียด a4:c1:38:00:00:11' });
  expect(link).toHaveAttribute('href', '/admin/sensors/11');
  expect(within(link.closest('tr')).getByText('MI_C')).toBeInTheDocument();
});

test('g4: a registered sensor that never sent data shows "ยังไม่เคยส่งข้อมูล" (light grey), not ออฟไลน์; one that went silent stays ออฟไลน์', async () => {
  overrides['GET /api/readings/latest'] = res(200, { sensors: [
    { sensorId: 2, temp: 25.1, ts: Date.now() - 3_600_000, online: false, neverReported: false },
    { sensorId: 3, temp: null, ts: null, online: false, neverReported: true },
  ] });
  renderAt('/admin/sensors');
  const fresh = (await screen.findByText('ห้องสมุด-1')).closest('tr');
  const badge = await within(fresh).findByText('ยังไม่เคยส่งข้อมูล');
  expect(badge).toHaveAttribute('data-tone', 'never');
  expect(within(fresh).queryByText('ออฟไลน์')).not.toBeInTheDocument();
  expect(within(screen.getByText('โต๊ะกลาง').closest('tr')).getByText('ออฟไลน์')).toBeInTheDocument();
});

test('g4 P6: after adding a sensor the centre field is back to "-- ยังไม่ระบุศูนย์ --" (it used to keep the previous centre)', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  const form = await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'หน้าต่าง');
  await user.type(within(form).getByLabelText('MAC'), 'a4c138112233');
  await user.selectOptions(within(form).getByLabelText('ศูนย์'), '2');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  // the success message names the centre the sensor went to
  expect(await screen.findByRole('status')).toHaveTextContent('เพิ่ม “หน้าต่าง” (a4:c1:38:11:22:33) ในศูนย์ ห้องสมุด แล้ว');
  await user.click(screen.getByRole('button', { name: 'ข้ามไปก่อน (สอบเทียบภายหลังได้)' }));
  const again = screen.getByRole('form', { name: 'เพิ่มเซนเซอร์' });
  expect(within(again).getByLabelText('ศูนย์')).toHaveValue('');
  expect(within(again).getByLabelText('ศูนย์')).toHaveDisplayValue('-- ยังไม่ระบุศูนย์ --');
});

test('g4 P6/P22: a sensor added without a centre says so; no doubled words ("เพิ่มเซนเซอร์ เซนเซอร์ ...")', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  const form = await screen.findByRole('form', { name: 'เพิ่มเซนเซอร์' });
  await user.type(within(form).getByLabelText('ชื่อเซนเซอร์'), 'เซนเซอร์ HQ2 A');
  await user.type(within(form).getByLabelText('MAC'), 'a4c138112233');
  await user.click(within(form).getByRole('button', { name: 'บันทึกเซนเซอร์' }));
  const msg = await screen.findByRole('status');
  expect(msg).toHaveTextContent('เพิ่ม “เซนเซอร์ HQ2 A” (a4:c1:38:11:22:33) แล้ว · ยังไม่ระบุศูนย์');
  expect(msg.textContent).not.toMatch(/เพิ่ม\s*เซนเซอร์ เซนเซอร์/);
});

test('g4 P16 + g2-fix: on phones the sensor card keeps the MAC and the centre; a calibrated sensor keeps its offset line, an uncalibrated one drops the empty cell', async () => {
  renderAt('/admin/sensors');
  const row = (await screen.findByText('โต๊ะกลาง')).closest('tr');
  expect(row.querySelector('[data-label="MAC"]')).not.toHaveClass('hide-mobile');
  expect(row.querySelector('[data-label="ศูนย์"]')).not.toHaveClass('hide-mobile');
  const cell = row.querySelector('[data-label="สอบเทียบ"]');
  expect(cell).not.toHaveClass('hide-mobile');
  expect(cell).toHaveTextContent('offset -0.30 °C');
  const plain = screen.getByText('ห้องสมุด-1').closest('tr').querySelector('[data-label="สอบเทียบ"]');
  expect(plain).toHaveClass('cell-empty');
});

test('g4 P16: the order stays the order they were added (no sorting by name or centre)', async () => {
  renderAt('/admin/sensors');
  await screen.findByText('โต๊ะกลาง');
  const names = screen.getAllByTestId(/^sensor-row-/).map((r) => r.querySelector('td a')?.textContent);
  expect(names).toEqual(['โต๊ะกลาง', 'ห้องสมุด-1', 'ตัวสำรอง', 'ตรงเป๊ะ', 'ปิดไว้']);
});

const cell = (row, label) => row.querySelector(`td[data-label="${label}"]`);

test('g4b mobile cards: value cells without data are marked cell-empty (hidden on phones); cells with data are not', async () => {
  renderAt('/admin/sensors');
  const full = (await screen.findByText('โต๊ะกลาง')).closest('tr');
  for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) expect(cell(full, l)).not.toHaveClass('cell-empty');
  const none = screen.getByText('ห้องสมุด-1').closest('tr'); // no reading at all
  for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) {
    expect(cell(none, l)).toHaveClass('cell-empty');
    expect(cell(none, l)).toHaveTextContent('-'); // the desktop table keeps its dash
  }
  for (const l of ['ชื่อ', 'MAC', 'ศูนย์', 'สถานะ']) expect(cell(none, l)).not.toHaveClass('cell-empty'); // identity + status always stay
  expect(cell(none, '')).not.toHaveClass('cell-empty'); // the actions stay
});

test('g4b mobile cards: a sensor with only a temperature hides just the missing battery / signal', async () => {
  overrides['GET /api/readings/latest'] = res(200, { sensors: [{ sensorId: 2, temp: 25.1, ts: Date.now(), online: true, battery: null, rssi: null }] });
  renderAt('/admin/sensors');
  const row = (await screen.findByText('โต๊ะกลาง')).closest('tr');
  await screen.findByText(/25\.1/);
  expect(cell(row, 'ค่าล่าสุด')).not.toHaveClass('cell-empty');
  expect(cell(row, 'แบตเตอรี่')).toHaveClass('cell-empty');
  expect(cell(row, 'สัญญาณ')).toHaveClass('cell-empty');
});

test('g4b mobile cards: a switched-off sensor shows no value cells', async () => {
  renderAt('/admin/sensors');
  const row = (await screen.findByText('ปิดไว้')).closest('tr');
  for (const l of ['ค่าล่าสุด', 'แบตเตอรี่', 'สัญญาณ']) expect(cell(row, l)).toHaveClass('cell-empty');
});

test('g4b list: the สอบเทียบ column is not rendered when no listed sensor is calibrated', async () => {
  overrides['GET /api/sensors'] = res(200, { sensors: [S3, SPARE, S8] });
  renderAt('/admin/sensors');
  await screen.findByText('ห้องสมุด-1');
  const table = screen.getByRole('table');
  expect(within(table).queryByRole('columnheader', { name: 'สอบเทียบ' })).not.toBeInTheDocument();
  expect(within(table).queryByTestId('calibration-cell')).not.toBeInTheDocument();
  expect(within(table).getAllByRole('columnheader')).toHaveLength(8); // ชื่อ MAC ศูนย์ สถานะ ค่าล่าสุด แบตเตอรี่ สัญญาณ + actions
});

test('g4b list: with one calibrated sensor the column shows, uncalibrated rows "-", calibrated rows keep offset', async () => {
  overrides['GET /api/sensors'] = res(200, { sensors: [S2, S3] });
  renderAt('/admin/sensors');
  await screen.findByText('โต๊ะกลาง');
  expect(within(screen.getByRole('table')).getByRole('columnheader', { name: 'สอบเทียบ' })).toBeInTheDocument();
  const cells = screen.getAllByTestId('calibration-cell').map((c) => c.textContent);
  expect(cells).toEqual(['offset -0.30 °C', '-']);
});

test('g4b list: the column follows the centre filter (only listed sensors count)', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  await screen.findByText('โต๊ะกลาง');
  expect(screen.getByRole('columnheader', { name: 'สอบเทียบ' })).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('กรองตามศูนย์'), '2'); // only ห้องสมุด-1, not calibrated
  expect(screen.queryByRole('columnheader', { name: 'สอบเทียบ' })).not.toBeInTheDocument();
});
