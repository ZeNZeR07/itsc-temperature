import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, act, within } from '@testing-library/react';
import DashboardPage from './DashboardPage.jsx';

const handlers = {};
vi.mock('../hooks/useSocket.js', () => ({
  useSocket: (event, fn) => {
    handlers[event] = fn;
  },
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: () => {},
}));

// recharts needs layout; stub it out so we test our own behaviour.
vi.mock('recharts', () => {
  const Box = ({ children }) => <div>{children}</div>;
  return {
    ResponsiveContainer: Box, LineChart: Box, Line: Box, XAxis: Box, YAxis: Box, Tooltip: Box,
    CartesianGrid: Box, ReferenceLine: Box, PieChart: Box, Pie: Box, Cell: Box, Legend: Box,
  };
});

const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const NOW = Date.now();

let summary;
let sensors;

beforeEach(() => {
  summary = { avgTemp: 24.5, onlineSensors: 2, totalSensors: 3, inRangePct24h: 90, openIncidents: 1, lastUpdate: NOW, tempMin: 18, tempMax: 26 };
  sensors = [
    { sensorId: 1, name: 'โต๊ะกลาง', roomId: 1, state: 'active', x_m: 6, y_m: 3, ts: NOW, temp: 27.0, humidity: 50, battery: 88, rssi: -70, online: true, inRange: false },
    { sensorId: 2, name: 'ประตู', roomId: 1, state: 'active', x_m: 12, y_m: 3, ts: NOW, temp: 24.0, humidity: 50, battery: 80, rssi: -70, online: true, inRange: true },
    { sensorId: 3, name: 'มุมห้อง', roomId: 1, state: 'active', x_m: 18, y_m: 3, ts: NOW - 999999, temp: 23.0, humidity: 50, battery: 70, rssi: -70, online: false, inRange: true },
  ];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === '/api/rooms') return json({ rooms: [{ id: 1, name: 'ITSC Corner Co-Working' }] });
    if (url === '/api/settings/public') return json({ temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/readings/latest')) return json({ sensors });
    if (url.startsWith('/api/dashboard/summary')) return json(summary);
    if (url.startsWith('/api/readings/history')) return json({ bucket: '1m', series: [] });
    throw new Error(`unexpected ${url}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('out-of-range sensor card shows นอกเกณฑ์ and blinks', async () => {
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: 'โต๊ะกลาง' })).closest('[data-testid="sensor-card"]');
  expect(within(card).getByText('นอกเกณฑ์')).toBeInTheDocument();
  expect(card.className).toContain('animate-blink');
  expect(within(card).getAllByText('27.0 °C').length).toBeGreaterThan(0);
});

test('offline sensor card shows ออฟไลน์', async () => {
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: 'มุมห้อง' })).closest('[data-testid="sensor-card"]');
  expect(within(card).getByText('ออฟไลน์')).toBeInTheDocument();
});

test('reading:new updates the card without reload', async () => {
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: 'โต๊ะกลาง' })).closest('[data-testid="sensor-card"]');
  await act(async () => {
    handlers['reading:new']({ sensorId: 1, ts: NOW + 1000, temp: 24.0, humidity: 51, battery: 88, rssi: -70 });
  });
  expect(within(card).getAllByText('24.0 °C').length).toBeGreaterThan(0);
  expect(within(card).queryByText('นอกเกณฑ์')).not.toBeInTheDocument();
});

test('summary avgTemp null shows ไม่มีข้อมูล, not 0', async () => {
  summary = { ...summary, avgTemp: null, inRangePct24h: null, lastUpdate: null };
  sensors = [];
  render(<DashboardPage />);
  const kpi = (await screen.findByText('อุณหภูมิเฉลี่ย')).closest('[data-testid="kpi"]');
  expect(within(kpi).getByText('ไม่มีข้อมูล')).toBeInTheDocument();
  expect(kpi.textContent).not.toContain('0.0');
});

test('shows the four KPI cards', async () => {
  render(<DashboardPage />);
  expect(await screen.findByText('อุณหภูมิเฉลี่ย')).toBeInTheDocument();
  expect(screen.getByText('เซนเซอร์ออนไลน์')).toBeInTheDocument();
  expect(await screen.findByText('2/3')).toBeInTheDocument();
  expect(screen.getByText('เหตุการณ์ที่เปิดอยู่')).toBeInTheDocument();
  expect(screen.getByText('อัปเดตล่าสุด')).toBeInTheDocument();
});
