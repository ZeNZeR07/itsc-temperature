import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SensorDetailPage from './SensorDetailPage.jsx';

vi.mock('recharts', async () => (await import('../../charts/chartMock.jsx')).chartMock());
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'ทดสอบ', role: 'staff' } }) }));

const res = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 3, 3, 0);
const SENSOR = { id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3, offset_c: 0.5, registered: 1 };
const HOURS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '11:00' })); // closes inside the 10:00-12:00 data
// newest first, as the API sends them
const rawRows = (n) => Array.from({ length: n }, (_, i) => ({ ts: T0 + (n - 1 - i) * MIN, temp_raw: 24, temp: 24.5, humidity: 50, battery: 88, rssi: -70 }));
let truncated;
const NOW = T0 + 119 * MIN; // the last row
let nowSpy;

beforeEach(() => {
  calls.length = 0;
  truncated = false;
  nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    calls.push(url);
    if (url === '/api/sensors') return res({ sensors: [SENSOR] });
    if (url === '/api/rooms') return res({ rooms: [{ id: 1, name: 'ห้อง 1', hours: HOURS }] });
    if (url === '/api/settings/public') return res({ temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/sensors/2/raw?from=')) return res({ rows: rawRows(20).slice(0, 10), truncated: false });
    if (url.startsWith('/api/sensors/2/raw')) return res({ rows: rawRows(120), truncated });
    if (url.startsWith('/api/incidents?')) return res({ incidents: [{ id: 5, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 2, opened_at: T0 + 30 * MIN, detail: {} }] });
    return res({});
  }));
});
afterEach(() => { vi.unstubAllGlobals(); nowSpy.mockRestore(); });

const renderTab = () => render(
  <MemoryRouter initialEntries={['/admin/sensors/2?tab=raw']}>
    <Routes><Route path="/admin/sensors/:id" element={<SensorDetailPage />} /></Routes>
  </MemoryRouter>,
);
const spanCalls = () => calls.filter((u) => u.startsWith('/api/sensors/2/raw?from='));

test('the raw chart has the zoom controls, the band, the closed hours and the incident mark', async () => {
  renderTab();
  await screen.findByTestId('zoomable-chart');
  expect(screen.getByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeInTheDocument();
  expect(screen.getByLabelText('เริ่มต้นช่วงที่ดู')).toBeInTheDocument();
  const legend = screen.getByRole('list', { name: 'คำอธิบายกราฟ' });
  expect(legend).toHaveTextContent('ค่าดิบ');
  expect(legend).toHaveTextContent('ค่าที่ใช้');
  await waitFor(() => expect(legend).toHaveTextContent('ช่วงที่ยอมรับได้ 18.0–26.0 °C')); // settings arrive after the rows
  expect(screen.getByRole('list', { name: 'คำอธิบายกราฟ' })).toHaveTextContent('ศูนย์ปิด');
  expect(await screen.findByRole('button', { name: /^เหตุการณ์: / })).toBeInTheDocument();
});

test('when every row of the hours fits (not cut off) zooming needs no new request', async () => {
  renderTab();
  await screen.findByTestId('zoomable-chart');
  fireEvent.change(screen.getByLabelText('สิ้นสุดช่วงที่ดู'), { target: { value: '30' } });
  expect(screen.getByRole('button', { name: 'รีเซ็ตซูม' })).toBeInTheDocument();
  await new Promise((r) => setTimeout(r, 350));
  expect(spanCalls()).toHaveLength(0);
});

test('when the newest 2000 rows cut data off, zooming asks for exactly that span', async () => {
  truncated = true;
  renderTab();
  await screen.findByTestId('zoomable-chart');
  fireEvent.change(screen.getByLabelText('สิ้นสุดช่วงที่ดู'), { target: { value: '30' } });
  await waitFor(() => expect(spanCalls()).toHaveLength(1));
  expect(spanCalls()[0]).toBe(`/api/sensors/2/raw?from=${NOW - 60 * MIN}&to=${NOW - 30 * MIN}`);
});

test('cut off at 2000 rows: the whole chosen period can be zoomed (not just the span of the newest rows), here the oldest hours of 24 h', async () => {
  truncated = true;
  renderTab();
  await screen.findByTestId('zoomable-chart');
  fireEvent.change(screen.getByRole('combobox', { name: 'ช่วงเวลา' }), { target: { value: '24' } });
  await waitFor(() => expect(calls.some((u) => u.startsWith('/api/sensors/2/raw?hours=24'))).toBe(true));
  await waitFor(() => expect(screen.getByLabelText('เริ่มต้นช่วงที่ดู')).toHaveAttribute('max', String(24 * 60)));
  fireEvent.change(screen.getByLabelText('สิ้นสุดช่วงที่ดู'), { target: { value: '120' } }); // 2 h after the start of the 24 h
  await waitFor(() => expect(spanCalls()).toHaveLength(1));
  expect(spanCalls()[0]).toBe(`/api/sensors/2/raw?from=${NOW - 24 * 60 * MIN}&to=${NOW - 24 * 60 * MIN + 120 * MIN}`);
});
