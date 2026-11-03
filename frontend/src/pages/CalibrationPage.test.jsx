import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render as rtlRender, screen, waitFor } from '@testing-library/react';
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
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    if (url === '/api/sensors') return res(200, { sensors: [{ id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', state: 'active', offset_c: 0 }] });
    if (url === '/api/calibration/sessions' && method === 'POST') return res(201, { session: session() });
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
  await user.click(screen.getByRole('button', { name: 'เริ่ม Calibration' }));
  await screen.findByText('0/5');
}

async function addPoint(user) {
  await user.clear(screen.getByLabelText('ค่า reference (°C)'));
  await user.type(screen.getByLabelText('ค่า reference (°C)'), '25');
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
  await user.click(screen.getByRole('button', { name: 'ข้าม (ใช้ offset = 0)' }));
  expect(screen.queryByText('0/5')).not.toBeInTheDocument();
  expect(calls.some((c) => c.url.endsWith('/apply'))).toBe(false);
});

test('discarding a session asks first; going back keeps the session', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  await user.click(screen.getByRole('button', { name: 'ยกเลิก session' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('จุดที่บันทึกไว้');
  await user.click(screen.getByRole('button', { name: 'กลับไปทำต่อ' }));
  expect(calls.some((c) => c.url.endsWith('/discard'))).toBe(false);
  expect(screen.getByText('0/5')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'ยกเลิก session' }));
  await user.click(screen.getByRole('button', { name: 'ทิ้ง session นี้' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/calibration/sessions/7/discard')).toBe(true));
});

test('shows the current offset of the chosen sensor and a toast per recorded point', async () => {
  const user = userEvent.setup();
  render(<><CalibrationPage /><Toaster /></>);
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  await user.selectOptions(screen.getByLabelText('เลือกเซนเซอร์'), '2');
  expect(screen.getByText('offset ปัจจุบัน: 0.00 °C')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'เริ่ม Calibration' }));
  await screen.findByText('0/5');
  await addPoint(user);
  expect(await screen.findByRole('status')).toHaveTextContent('บันทึกจุดที่ 1 แล้ว');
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
  expect(screen.getByRole('button', { name: 'เริ่ม Calibration' })).toBeEnabled();
});

test('an unknown ?sensorId= is ignored', async () => {
  render(<CalibrationPage />, '/calibration?sensorId=99');
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  expect(screen.getByLabelText('เลือกเซนเซอร์')).toHaveValue('');
});
