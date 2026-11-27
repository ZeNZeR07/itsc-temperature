import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import HistoryPage from './HistoryPage.jsx';

let authUser;
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: authUser }) }));
vi.mock('recharts', async () => (await import('../charts/chartMock.jsx')).chartMock());

const res = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
const MIN = 60_000;
const BASE_TS = Date.UTC(2026, 10, 3, 3, 0); // 3 Nov 2026 10:00 Bangkok (a Tuesday)
const HOURS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '12:00' })); // closes 12:00: inside the data

const points = (n, step = MIN) => Array.from({ length: n }, (_, i) => ({ ts: BASE_TS + i * step, avg: 24, min: 24, max: 24 }));
let rooms;
let incidents;

beforeEach(() => {
  calls.length = 0;
  authUser = { role: 'staff' };
  rooms = [{ id: 1, name: 'ห้อง 1', hours: HOURS }];
  incidents = [];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    calls.push(url);
    if (url === '/api/rooms') return res({ rooms });
    if (url === '/api/sensors') return res({ sensors: [{ id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active' }] });
    if (url === '/api/settings/public') return res({ temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/incidents?')) return res({ incidents });
    if (url.startsWith('/api/readings/history')) {
      const u = new URL(url, 'http://x');
      const raw = u.searchParams.get('bucket') === 'raw';
      return res({ bucket: raw ? 'raw' : '1m', series: [{ sensorId: 1, points: raw ? points(60, 30_000) : points(180) }] });
    }
    return res({});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const renderPage = () => render(<MemoryRouter><HistoryPage /></MemoryRouter>);
const historyCalls = () => calls.filter((u) => u.startsWith('/api/readings/history'));

test('the chart has the zoom controls, the allowed-range band and the closed-hours shading', async () => {
  renderPage();
  await screen.findByTestId('zoomable-chart');
  expect(screen.getByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeInTheDocument();
  expect(screen.getByLabelText('เริ่มต้นช่วงที่ดู')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'รีเซ็ตซูม' })).toBeNull();
  const areas = screen.getAllByTestId('ref-area');
  const band = areas.find((a) => a.dataset.y1);
  expect([band.dataset.y1, band.dataset.y2]).toEqual(['18', '26']); // from the settings, not hardcoded
  const closed = areas.filter((a) => a.dataset.x1);
  expect(closed.length).toBeGreaterThan(0); // the centre closes at 12:00 inside the data
  const legend = screen.getByRole('list', { name: 'คำอธิบายกราฟ' });
  expect(legend).toHaveTextContent('ช่วงที่ยอมรับได้ 18.0–26.0 °C');
  expect(legend).toHaveTextContent('ศูนย์ปิด');
});

test('a centre without opening hours has no closed shading', async () => {
  rooms = [{ id: 1, name: 'ห้อง 1', hours: [] }];
  renderPage();
  await screen.findByTestId('zoomable-chart');
  expect(screen.getAllByTestId('ref-area').filter((a) => a.dataset.x1)).toHaveLength(0);
  expect(screen.getByRole('list', { name: 'คำอธิบายกราฟ' })).not.toHaveTextContent('ศูนย์ปิด');
});

test('incident marks: the incidents of the shown sensors are asked for with the range and drawn with their Thai title', async () => {
  incidents = [{ id: 11, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 1, opened_at: BASE_TS + 30 * MIN, detail: {} }];
  renderPage();
  const mark = await screen.findByRole('button', { name: /^เหตุการณ์: / });
  fireEvent.click(mark);
  expect(screen.getByRole('link', { name: 'ดูเหตุการณ์' })).toHaveAttribute('href', '/incidents/11');
  expect(calls.some((u) => /^\/api\/incidents\?from=\d+&to=\d+&limit=200&roomId=1$/.test(u))).toBe(true);
});

test('zooming into a small span asks for finer data of just that span; the coarse chart stays until it arrives', async () => {
  renderPage();
  await screen.findByTestId('zoomable-chart');
  expect(Number(screen.getByTestId('chart').dataset.rows)).toBe(180);
  fireEvent.change(screen.getByLabelText('สิ้นสุดช่วงที่ดู'), { target: { value: '30' } }); // 30 minutes after the first point
  expect(screen.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeInTheDocument();
  await waitFor(() => expect(historyCalls().some((u) => u.includes('bucket=raw'))).toBe(true));
  const url = historyCalls().find((u) => u.includes('bucket=raw'));
  expect(url).toContain(`from=${BASE_TS}`);
  expect(url).toContain(`to=${BASE_TS + 30 * MIN}`);
  expect(url).not.toContain('values=raw'); // calibrated values stay calibrated
  await waitFor(() => expect(Number(screen.getByTestId('chart').dataset.rows)).toBeLessThan(180));
});

test('no raw rows for the zoomed span (older than raw retention / a sensor gap): the chart and "รีเซ็ตซูม" stay', async () => {
  const base = globalThis.fetch;
  globalThis.fetch = vi.fn(async (url) => {
    if (url.startsWith('/api/readings/history') && url.includes('bucket=raw')) {
      calls.push(url);
      return res({ bucket: 'raw', series: [{ sensorId: 1, points: [] }] });
    }
    return base(url);
  });
  renderPage();
  await screen.findByTestId('zoomable-chart');
  fireEvent.change(screen.getByLabelText('สิ้นสุดช่วงที่ดู'), { target: { value: '30' } });
  await waitFor(() => expect(historyCalls().some((u) => u.includes('bucket=raw'))).toBe(true));
  await new Promise((r) => setTimeout(r, 400)); // the debounced request has been answered
  expect(screen.getByTestId('zoomable-chart')).toBeInTheDocument();
  expect(Number(screen.getByTestId('chart').dataset.rows)).toBeGreaterThan(0); // the coarse rows of that span are still drawn
  expect(screen.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeInTheDocument();
});

test('the raw / calibrated choice keeps the zoom and fetches the finer data in that mode', async () => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByTestId('zoomable-chart');
  fireEvent.change(screen.getByLabelText('สิ้นสุดช่วงที่ดู'), { target: { value: '30' } });
  await user.selectOptions(screen.getByLabelText('ค่าที่แสดง'), 'raw');
  await screen.findByTestId('zoomable-chart');
  expect(screen.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeInTheDocument(); // still zoomed
  await waitFor(() => expect(historyCalls().some((u) => u.includes('bucket=raw') && u.includes('values=raw'))).toBe(true));
});

test('changing the range drops the zoom', async () => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByTestId('zoomable-chart');
  fireEvent.change(screen.getByLabelText('สิ้นสุดช่วงที่ดู'), { target: { value: '30' } });
  expect(screen.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '7 วัน' }));
  await screen.findByTestId('zoomable-chart');
  expect(screen.queryByRole('button', { name: 'รีเซ็ตซูม' })).toBeNull();
});

test('a viewer gets the same chart controls (and no extra data: the same history request as before)', async () => {
  authUser = { role: 'viewer' };
  renderPage();
  await screen.findByTestId('zoomable-chart');
  expect(screen.getByLabelText('เริ่มต้นช่วงที่ดู')).toBeInTheDocument();
  expect(historyCalls()[0]).toMatch(/bucket=auto/);
});

test('raw rows cover only part of the zoomed span (raw is kept 30 days): the rest is filled with 1 minute values, not left empty', async () => {
  const base = globalThis.fetch;
  globalThis.fetch = vi.fn(async (url) => {
    if (url.startsWith('/api/readings/history') && url.includes('bucket=raw')) {
      calls.push(url);
      return res({ bucket: 'raw', series: [{ sensorId: 1, points: Array.from({ length: 21 }, (_, i) => ({ ts: BASE_TS + 20 * MIN + i * 30_000, avg: 24, min: 24, max: 24 })) }] });
    }
    if (url.startsWith('/api/readings/history') && url.includes('bucket=1m')) {
      calls.push(url);
      return res({ bucket: '1m', series: [{ sensorId: 1, points: points(30) }] });
    }
    return base(url);
  });
  renderPage();
  await screen.findByTestId('zoomable-chart');
  fireEvent.change(screen.getByLabelText('สิ้นสุดช่วงที่ดู'), { target: { value: '30' } });
  await waitFor(() => expect(historyCalls().some((u) => u.includes('bucket=1m'))).toBe(true));
  const url = historyCalls().find((u) => u.includes('bucket=1m'));
  expect(url).toContain(`from=${BASE_TS}`);
  expect(url).toContain(`to=${BASE_TS + 30 * MIN}`);
  await waitFor(() => {
    const ts = JSON.parse(screen.getByTestId('chart').dataset.json).map((r) => r.ts);
    expect(ts).toContain(BASE_TS + 5 * MIN); // before the first raw row: the 1 minute value
    expect(ts).toContain(BASE_TS + 20 * MIN + 30_000); // inside the raw rows: raw
  });
});

test('no raw rows at all for the zoomed span (older than 30 days) but 1 minute values exist: those are drawn, not the coarse hours', async () => {
  globalThis.fetch = vi.fn(async (url) => {
    calls.push(url);
    if (url === '/api/rooms') return res({ rooms });
    if (url === '/api/sensors') return res({ sensors: [{ id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active' }] });
    if (url === '/api/settings/public') return res({ temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/incidents?')) return res({ incidents });
    if (url.startsWith('/api/readings/history')) {
      const bk = new URL(url, 'http://x').searchParams.get('bucket');
      if (bk === 'raw') return res({ bucket: 'raw', series: [{ sensorId: 1, points: [] }] });
      if (bk === '1m') return res({ bucket: '1m', series: [{ sensorId: 1, points: points(120) }] });
      return res({ bucket: '1h', series: [{ sensorId: 1, points: points(3, 60 * MIN) }] });
    }
    return res({});
  });
  renderPage();
  await screen.findByTestId('zoomable-chart');
  fireEvent.change(screen.getByLabelText('สิ้นสุดช่วงที่ดู'), { target: { value: '30' } });
  await waitFor(() => expect(historyCalls().some((u) => u.includes('bucket=1m'))).toBe(true));
  await waitFor(() => {
    const ts = JSON.parse(screen.getByTestId('chart').dataset.json).map((r) => r.ts);
    expect(ts).toContain(BASE_TS + 15 * MIN); // a 1 minute value inside the zoomed span
  });
  expect(screen.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeInTheDocument();
});
