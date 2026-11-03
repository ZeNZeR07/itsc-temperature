import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import SensorsPage from './SensorsPage.jsx';
import SensorDetailPage from './SensorDetailPage.jsx';
import { CalibrationRedirect } from '../../App.jsx';

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let overrides;
const ROOMS = [{ id: 1, name: 'Co-Working' }, { id: 2, name: 'ห้องสมุด' }];
const HEARD = { id: 5, mac: 'a4c138aaaaaa', name: 'MI_A4C138AAAAAA', room_id: null, state: 'unassigned', offset_c: 0 };
const S2 = { id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3, offset_c: -0.3 };
const S3 = { id: 3, mac: 'a4c138000003', name: 'ห้องสมุด-1', room_id: 2, state: 'active', x_m: null, y_m: null, offset_c: 0 };

beforeEach(() => {
  calls.length = 0;
  overrides = {};
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    if (key === 'GET /api/sensors') return res(200, { sensors: [HEARD, S2, S3] });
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
  expect(within(screen.getByText('ห้องสมุด-1').closest('tr')).getByText('ยังไม่สอบเทียบ')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('กรองตามศูนย์'), '2');
  expect(screen.queryByText('โต๊ะกลาง')).not.toBeInTheDocument();
  expect(screen.getByText('ห้องสมุด-1')).toBeInTheDocument();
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
  expect(await screen.findByRole('button', { name: 'เริ่ม Calibration' })).toBeEnabled();
  expect(await screen.findByText('นำไปใช้แล้ว')).toBeInTheDocument();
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
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'โต๊ะกลาง 2', roomId: 2, state: 'active' }));
});

test('old /calibration?sensorId= redirects to the detail calibration tab', () => {
  renderAt('/calibration?sensorId=2');
  expect(screen.getByTestId('where')).toHaveTextContent('/admin/sensors/2?tab=calibration');
});
