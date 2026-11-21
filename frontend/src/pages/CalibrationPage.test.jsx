import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import CalibrationPage from './CalibrationPage.jsx';
import { Toaster } from '../components/Toast.jsx';

vi.mock('recharts', () => {
  const Box = ({ children }) => <div>{children}</div>;
  return { ResponsiveContainer: Box, LineChart: Box, Line: Box, XAxis: Box, YAxis: Box, Tooltip: Box, CartesianGrid: Box, Legend: Box };
});

// The page reads ?sensorId= from the URL, so it renders inside a router.
const render = (ui, path = '/calibration') => rtlRender(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let points;
let offset;
let startReused;

function session(status = 'open') {
  const n = points.length;
  return {
    id: 7, sensor_id: 2, status, points,
    result: n ? { n, meanError: 0.5, sd: n > 1 ? 0.1 : null, suggestedOffset: -0.5 } : null,
  };
}

beforeEach(() => {
  calls.length = 0;
  points = [];
  offset = 0;
  startReused = false;
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    if (url === '/api/sensors') return res(200, { sensors: [{ id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', state: 'active', offset_c: offset, calibrated_at: offset ? 1 : null }] });
    if (url === '/api/readings/latest') return res(200, { sensors: [{ sensorId: 2, ts: Date.now() - 5000, temp: 24.1, tempRaw: 24.6 }] });
    if (url === '/api/calibration/sensors/2/reset' && method === 'POST') { const previousOffset = offset; offset = 0; return res(200, { previousOffset, discardedSessions: 0, sensor: { id: 2, offset_c: 0, calibrated_at: null } }); }
    if (url === '/api/calibration/sessions' && method === 'POST') return startReused ? res(200, { session: session(), reused: true }) : res(201, { session: session() });
    if (url === '/api/calibration/sessions/7/points') {
      points = [...points, { id: points.length + 1, at: Date.now(), reference_temp: 25, sensor_temp: 25.5 }];
      return res(201, { point: points.at(-1), session: session() });
    }
    if (url === '/api/calibration/sessions/7/apply') return res(200, { session: session('applied') });
    if (url.startsWith('/api/calibration/compare')) return res(200, { bucket: 'raw', series: [] });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function startWizard(user) {
  render(<CalibrationPage />);
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  await user.selectOptions(screen.getByLabelText('เลือกเซนเซอร์'), '2');
  await user.click(screen.getByRole('button', { name: 'เริ่มสอบเทียบ' }));
  await screen.findByText('0/5');
}

async function addPoint(user) {
  await user.clear(screen.getByLabelText('อุณหภูมิจากเครื่องวัดอ้างอิง (°C)'));
  await user.type(screen.getByLabelText('อุณหภูมิจากเครื่องวัดอ้างอิง (°C)'), '25');
  await user.click(screen.getByRole('button', { name: 'บันทึกจุด' }));
}

test('apply is disabled with 4 points and enabled at the 5th', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  for (let i = 1; i <= 4; i += 1) {
    await addPoint(user);
    await screen.findByText(`${i}/5`);
  }
  expect(screen.getByRole('button', { name: 'นำไปใช้' })).toBeDisabled();
  await addPoint(user);
  await screen.findByText('5/5');
  expect(screen.getByRole('button', { name: 'นำไปใช้' })).toBeEnabled();
});

test('shows mean error, SD and suggested offset', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  await addPoint(user);
  await addPoint(user);
  expect(await screen.findByText(/ความคลาดเคลื่อนเฉลี่ย: 0\.50 °C/)).toBeInTheDocument();
  expect(screen.getByText(/SD: 0\.10/)).toBeInTheDocument();
  expect(screen.getByText(/offset ที่แนะนำ: -0\.50 °C/)).toBeInTheDocument();
});

test('apply posts to the apply endpoint', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  for (let i = 0; i < 5; i += 1) await addPoint(user);
  await screen.findByText('5/5');
  await user.click(screen.getByRole('button', { name: 'นำไปใช้' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/calibration/sessions/7/apply' && c.method === 'POST')).toBe(true));
});

test('skip closes the wizard without any apply/discard call', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  await user.click(screen.getByRole('button', { name: 'ข้าม (ไม่เปลี่ยน offset)' }));
  expect(screen.queryByText('0/5')).not.toBeInTheDocument();
  expect(calls.some((c) => c.url.endsWith('/apply'))).toBe(false);
});

test('discarding a calibration round asks first; going back keeps the round', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  await user.click(screen.getByRole('button', { name: 'ยกเลิกรอบสอบเทียบ' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('จุดที่บันทึกไว้');
  await user.click(screen.getByRole('button', { name: 'กลับไปทำต่อ' }));
  expect(calls.some((c) => c.url.endsWith('/discard'))).toBe(false);
  expect(screen.getByText('0/5')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'ยกเลิกรอบสอบเทียบ' }));
  await user.click(screen.getByRole('button', { name: 'ทิ้งรอบนี้' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/calibration/sessions/7/discard')).toBe(true));
});

test('shows the current offset of the chosen sensor; recording a point shows no toast (the counter and the table say it)', async () => {
  const user = userEvent.setup();
  render(<><CalibrationPage /><Toaster /></>);
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  await user.selectOptions(screen.getByLabelText('เลือกเซนเซอร์'), '2');
  expect(screen.getByText('offset ปัจจุบัน: 0.00 °C')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'เริ่มสอบเทียบ' }));
  await screen.findByText('0/5');
  await addPoint(user);
  expect(await screen.findByText('1/5')).toBeInTheDocument();
  expect(screen.queryByText(/บันทึกจุดที่ 1 แล้ว/)).not.toBeInTheDocument();
});

test('a failed sensor list load is reported with retry', async () => {
  fetch.mockImplementation(async () => res(500, {}));
  render(<CalibrationPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('โหลดรายชื่อเซนเซอร์ไม่สำเร็จ');
});

test('comparison tab loads /api/calibration/compare', async () => {
  const user = userEvent.setup();
  render(<CalibrationPage />);
  await user.click(await screen.findByRole('tab', { name: 'เปรียบเทียบเซนเซอร์' }));
  await user.click(await screen.findByLabelText('โต๊ะกลาง'));
  await user.click(screen.getByRole('button', { name: 'แสดงกราฟ' }));
  await waitFor(() => expect(calls.some((c) => c.url.startsWith('/api/calibration/compare'))).toBe(true));
});

test('?sensorId= pre-selects that sensor (link from ตั้งค่าศูนย์)', async () => {
  render(<CalibrationPage />, '/calibration?sensorId=2');
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  await waitFor(() => expect(screen.getByLabelText('เลือกเซนเซอร์')).toHaveValue('2'));
  expect(screen.getByText('offset ปัจจุบัน: 0.00 °C')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'เริ่มสอบเทียบ' })).toBeEnabled();
});

test('an unknown ?sensorId= is ignored', async () => {
  render(<CalibrationPage />, '/calibration?sensorId=99');
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  expect(screen.getByLabelText('เลือกเซนเซอร์')).toHaveValue('');
});

test('the reference field says what to type, shows the sensor raw value, warns on a typed difference', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  expect(screen.getByText(/อ่านค่าจากเทอร์โมมิเตอร์ที่วางข้างเซนเซอร์ แล้วกรอกตามที่เห็น เช่น 24\.6/)).toBeInTheDocument();
  expect(await screen.findByTestId('sensor-now')).toHaveTextContent('24.60 °C');
  expect(screen.getByTestId('sensor-now')).toHaveTextContent(/ค่าดิบ/);
  const field = screen.getByLabelText('อุณหภูมิจากเครื่องวัดอ้างอิง (°C)');
  await user.type(field, '24.7');
  expect(screen.queryByText(/ค่าห่างจากเซนเซอร์เกิน 5 °C/)).not.toBeInTheDocument();
  await user.clear(field);
  await user.type(field, '-0.3');
  expect(screen.getByText(/ค่าห่างจากเซนเซอร์เกิน 5 °C — กรอกค่าที่อ่านได้จริง ไม่ใช่ผลต่าง\?/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'บันทึกจุด' })).toBeEnabled(); // a warning, not a block
});

test('the result explains the offset in plain Thai and previews it before นำไปใช้', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  await addPoint(user);
  expect(await screen.findByTestId('offset-preview')).toHaveTextContent('-0.50 °C');
  expect(screen.getByTestId('offset-preview')).toHaveTextContent(/ระบบจะลบ 0\.50 °C ให้ทุกค่าใหม่ของเซนเซอร์/);
  // the apply button is still locked at 1 point, so the preview says so
  expect(screen.getByTestId('offset-preview')).toHaveTextContent('(ต้องครบ 5 จุดก่อน)');
  for (let i = 2; i <= 5; i += 1) {
    await addPoint(user);
    await screen.findByText(`${i}/5`);
  }
  expect(screen.getByTestId('offset-preview')).not.toHaveTextContent('ต้องครบ 5 จุดก่อน');
});

test('starting again goes back to the session that is already open, and says so', async () => {
  const user = userEvent.setup();
  startReused = true;
  points = [{ id: 1, at: Date.now(), reference_temp: 25, sensor_temp: 25.5 }];
  render(<CalibrationPage />);
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  await user.selectOptions(screen.getByLabelText('เลือกเซนเซอร์'), '2');
  await user.click(screen.getByRole('button', { name: 'เริ่มสอบเทียบ' }));
  expect(await screen.findByText('1/5')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('มีรอบสอบเทียบที่เปิดค้างอยู่');
});

test('reset button only when offset is not 0; the confirm names the offset and says old values are not recalculated', async () => {
  const user = userEvent.setup();
  render(<CalibrationPage />);
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  await user.selectOptions(screen.getByLabelText('เลือกเซนเซอร์'), '2');
  expect(screen.queryByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' })).not.toBeInTheDocument();
});

test('reset: confirm, POST /sensors/:id/reset, the offset shows 0 and the button goes away', async () => {
  const user = userEvent.setup();
  offset = -0.5;
  render(<CalibrationPage />);
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  await user.selectOptions(screen.getByLabelText('เลือกเซนเซอร์'), '2');
  expect(screen.getByText('offset ปัจจุบัน: -0.50 °C')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' }));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('-0.50 °C');
  expect(dialog).toHaveTextContent('ไม่ถูกคำนวณใหม่');
  // no round is open, so the way out is a plain "ยกเลิก"
  expect(screen.queryByRole('button', { name: 'กลับไปทำต่อ' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
  expect(calls.some((c) => c.url.endsWith('/reset'))).toBe(false);
  await user.click(screen.getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/calibration/sensors/2/reset' && c.method === 'POST')).toBe(true));
  expect(await screen.findByText('offset ปัจจุบัน: 0.00 °C')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'คืนค่าเป็นข้อมูลดิบ (offset 0)' })).not.toBeInTheDocument();
});
