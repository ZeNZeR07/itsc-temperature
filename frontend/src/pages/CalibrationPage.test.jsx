import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render as rtlRender, screen, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import CalibrationPage, { Wizard } from './CalibrationPage.jsx';
import { Toaster } from '../components/Toast.jsx';

vi.mock('recharts', async () => (await import('../charts/chartMock.jsx')).chartMock());

// The page reads ?sensorId= from the URL, so it renders inside a router.
const render = (ui, path = '/calibration') => rtlRender(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let points;
let offset;
let startReused;
let openList; // sessions the GET list returns for sensor 2
let nextPointInMs;
let spread;
let suggested;

function session(status = 'open') {
  const n = points.length;
  return {
    id: 7, sensor_id: 2, status, points,
    result: n ? { n, meanError: 0.5, sd: n > 1 ? 0.1 : null, suggestedOffset: suggested, spread: n > 1 ? spread : null } : null,
    nextPointInMs,
  };
}

beforeEach(() => {
  calls.length = 0;
  points = [];
  offset = 0;
  startReused = false;
  openList = [];
  nextPointInMs = 0;
  spread = 0.1;
  suggested = -0.5;
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    if (url === '/api/sensors') return res(200, { sensors: [{ id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', state: 'active', offset_c: offset, calibrated_at: offset ? 1 : null }] });
    if (url === '/api/calibration/sensors/2/live') return res(200, { avg: 24.6, n: 4, latestTs: Date.now() - 5000, latestRaw: 24.7 });
    if (url === '/api/calibration/sessions?sensorId=2') return res(200, { sessions: openList });
    if (url === '/api/calibration/sessions/7' && method === 'GET') return res(200, { session: session() });
    if (url === '/api/calibration/sessions/7/discard' && method === 'POST') return res(200, { session: session('discarded') });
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
  await user.click(screen.getByRole('button', { name: 'ยกเลิกรอบนี้' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('จุดที่บันทึกไว้');
  await user.click(screen.getByRole('button', { name: 'กลับไปทำต่อ' }));
  expect(calls.some((c) => c.url.endsWith('/discard'))).toBe(false);
  expect(screen.getByText('0/5')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'ยกเลิกรอบนี้' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ยกเลิกรอบนี้' }));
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
  await waitFor(() => expect(screen.getByTestId('sensor-now')).toHaveTextContent('24.60 °C'));
  expect(screen.getByTestId('sensor-now')).toHaveTextContent('ค่าเฉลี่ยเซนเซอร์ 3 นาทีล่าสุด');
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

// --- g8-calibration-flow ---
const pick = async (user) => {
  render(<CalibrationPage />);
  await screen.findByRole('option', { name: 'โต๊ะกลาง' });
  await user.selectOptions(screen.getByLabelText('เลือกเซนเซอร์'), '2');
};

test('an unfinished round shows a box with ทำต่อ / ยกเลิกรอบนี้ and no start button', async () => {
  const user = userEvent.setup();
  openList = [{ id: 7, sensor_id: 2, status: 'open', started_at: Date.now() - 3600_000, point_count: 3 }];
  points = [1, 2, 3].map((i) => ({ id: i, at: Date.now() - i * 400_000, reference_temp: 25, sensor_temp: 25.5 }));
  await pick(user);
  const box = await screen.findByTestId('open-session');
  expect(box).toHaveTextContent(/มีรอบที่ยังไม่เสร็จ — เริ่ม .+ · บันทึกแล้ว 3\/5 จุด/);
  expect(screen.queryByRole('button', { name: 'เริ่มสอบเทียบ' })).not.toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'ทำต่อ' }));
  expect(await screen.findByText('3/5')).toBeInTheDocument(); // steps 2-4 are open on that round
  expect(screen.queryByTestId('open-session')).not.toBeInTheDocument();
  expect(calls.some((c) => c.url === '/api/calibration/sessions/7' && c.method === 'GET')).toBe(true);
});

test('ยกเลิกรอบนี้ asks first, then discards and brings the start button back', async () => {
  const user = userEvent.setup();
  openList = [{ id: 7, sensor_id: 2, status: 'open', started_at: Date.now() - 3600_000, point_count: 0 }];
  await pick(user);
  await user.click(await screen.findByRole('button', { name: 'ยกเลิกรอบนี้' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('จุดที่บันทึกไว้ 0 จุด');
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'กลับไปก่อน' }));
  expect(calls.some((c) => c.url.endsWith('/discard'))).toBe(false);
  await user.click(screen.getByRole('button', { name: 'ยกเลิกรอบนี้' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ยกเลิกรอบนี้' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/calibration/sessions/7/discard' && c.method === 'POST')).toBe(true));
  expect(await screen.findByRole('button', { name: 'เริ่มสอบเทียบ' })).toBeInTheDocument();
  expect(screen.queryByTestId('open-session')).not.toBeInTheDocument();
});

test('no unfinished round -> no box, the start button is there', async () => {
  const user = userEvent.setup();
  await pick(user);
  expect(await screen.findByRole('button', { name: 'เริ่มสอบเทียบ' })).toBeInTheDocument();
  expect(screen.queryByTestId('open-session')).not.toBeInTheDocument();
});

test('the save button counts down until the next point is allowed (5 min between points)', async () => {
  const user = userEvent.setup();
  nextPointInMs = 200_000;
  points = [{ id: 1, at: Date.now() - 100_000, reference_temp: 25, sensor_temp: 25.5 }];
  startReused = true;
  await pick(user);
  await user.click(await screen.findByRole('button', { name: 'เริ่มสอบเทียบ' }));
  const btn = await screen.findByRole('button', { name: 'บันทึกจุดถัดไปได้ในอีก 3:20' });
  expect(btn).toBeDisabled();
  expect(screen.getByText(/ค่าเฉลี่ยเซนเซอร์ 3 นาทีล่าสุด/)).toBeInTheDocument();
});

test('countdown ends by itself and the button becomes usable again', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    nextPointInMs = 3000;
    startReused = true;
    await pick(user);
    await user.click(await screen.findByRole('button', { name: 'เริ่มสอบเทียบ' }));
    expect(await screen.findByRole('button', { name: /บันทึกจุดถัดไปได้ในอีก 0:0[23]/ })).toBeDisabled();
    await act(async () => { vi.advanceTimersByTime(4000); });
    expect(await screen.findByRole('button', { name: 'บันทึกจุด' })).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
});

test('a 409 too_soon from the server shows its message and starts the countdown', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  const base = fetch.getMockImplementation();
  fetch.mockImplementation(async (url, init = {}) => (url === '/api/calibration/sessions/7/points'
    ? res(409, { error: 'too_soon', secondsLeft: 125, message: 'บันทึกจุดถัดไปได้ในอีก 2:05 (แต่ละจุดต้องห่างกันอย่างน้อย 5 นาที)' })
    : base(url, init)));
  await addPoint(user);
  expect(await screen.findByRole('alert')).toHaveTextContent('บันทึกจุดถัดไปได้ในอีก 2:05');
  expect(screen.getByRole('button', { name: /บันทึกจุดถัดไปได้ในอีก 2:0[45]/ })).toBeDisabled();
});

test('with a single point step 3 shows no "ค่าแกว่ง" (nothing to compare yet)', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  await addPoint(user);
  await screen.findByText('1/5');
  expect(screen.queryByText(/ค่าแกว่งของจุด/)).not.toBeInTheDocument();
});

test('an unsteady result (errors spread > 0.3 °C) warns in step 3 and asks again before นำไปใช้ — still allowed', async () => {
  const user = userEvent.setup();
  spread = 0.45;
  await startWizard(user);
  for (let i = 1; i <= 5; i += 1) {
    await addPoint(user);
    await screen.findByText(`${i}/5`);
  }
  expect(screen.getByTestId('apply-warnings')).toHaveTextContent('ค่ายังไม่นิ่ง — วางเครื่องวัดให้ติดเซนเซอร์แล้วรอเพิ่ม');
  expect(screen.getByTestId('apply-warnings')).not.toHaveTextContent('offset สูงผิดปกติ');
  await user.click(screen.getByRole('button', { name: 'นำไปใช้' }));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('ค่ายังไม่นิ่ง');
  await user.click(within(dialog).getByRole('button', { name: 'กลับไปตรวจ' }));
  expect(calls.some((c) => c.url.endsWith('/apply'))).toBe(false);
  await user.click(screen.getByRole('button', { name: 'นำไปใช้' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'นำไปใช้ต่อ' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/calibration/sessions/7/apply' && c.method === 'POST')).toBe(true));
});

test('|offset| > 2 °C warns "offset สูงผิดปกติ"', async () => {
  const user = userEvent.setup();
  suggested = -2.4;
  await startWizard(user);
  await addPoint(user);
  expect(await screen.findByTestId('apply-warnings')).toHaveTextContent('offset สูงผิดปกติ — ตรวจว่ากรอกค่าที่อ่านได้จริง');
});

test('a normal result: no warning and apply goes straight through', async () => {
  const user = userEvent.setup();
  await startWizard(user);
  for (let i = 1; i <= 5; i += 1) {
    await addPoint(user);
    await screen.findByText(`${i}/5`);
  }
  expect(screen.queryByTestId('apply-warnings')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'นำไปใช้' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await waitFor(() => expect(calls.some((c) => c.url.endsWith('/apply'))).toBe(true));
});

test('the parent is told when a round starts and when a point is saved (so its history stays current)', async () => {
  const user = userEvent.setup();
  const onProgress = vi.fn();
  render(<Wizard sensors={[{ id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', state: 'active', offset_c: 0 }]} initialSensorId={2} onProgress={onProgress} />);
  await user.click(await screen.findByRole('button', { name: 'เริ่มสอบเทียบ' }));
  await screen.findByText('0/5');
  expect(onProgress).toHaveBeenCalledTimes(1);
  await addPoint(user);
  await screen.findByText('1/5');
  expect(onProgress).toHaveBeenCalledTimes(2);
});

test('g9: the comparison chart is zoomable and shows the allowed-range band', async () => {
  const base = globalThis.fetch;
  const T = Date.UTC(2026, 10, 3, 3, 0);
  vi.stubGlobal('fetch', vi.fn(async (url, ...rest) => {
    if (url.startsWith('/api/calibration/compare')) return res(200, { bucket: 'raw', series: [{ sensorId: 1, points: Array.from({ length: 30 }, (_, i) => ({ ts: T + i * 60000, avg: 24 })) }] });
    if (url === '/api/settings/public') return res(200, { temp_min: 18, temp_max: 26 });
    return base(url, ...rest);
  }));
  const user = userEvent.setup();
  render(<CalibrationPage />);
  await user.click(await screen.findByRole('tab', { name: 'เปรียบเทียบเซนเซอร์' }));
  await user.click(await screen.findByLabelText('โต๊ะกลาง'));
  await user.click(screen.getByRole('button', { name: 'แสดงกราฟ' }));
  const chart = await screen.findByTestId('zoomable-chart');
  expect(within(chart).getByLabelText('เริ่มต้นช่วงที่ดู')).toBeInTheDocument();
  await waitFor(() => expect(within(chart).getByRole('list', { name: 'คำอธิบายกราฟ' })).toHaveTextContent('ช่วงที่ยอมรับได้ 18.0–26.0 °C'));
  // the band never stretches the Y axis here: a 0.x °C difference between two sensors has to stay visible
  const band = within(chart).getAllByTestId('ref-area').find((x) => x.dataset.y1);
  expect(band.dataset.overflow).toBe('hidden');
  const [lo, hi] = JSON.parse(within(chart).getByTestId('y-axis').dataset.domain);
  expect(lo).toBeGreaterThan(22);
  expect(hi).toBeLessThan(27);
});
