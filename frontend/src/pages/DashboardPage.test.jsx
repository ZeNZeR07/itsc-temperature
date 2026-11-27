import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render as rtlRender, screen, act, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DashboardPage from './DashboardPage.jsx';
import { formatTime } from '../lib/format.js';

// The page links to /incidents, so it needs a router.
const render = (ui) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

const handlers = {};
vi.mock('../hooks/useSocket.js', () => ({
  useSocket: (event, fn) => {
    handlers[event] = fn;
  },
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: () => {},
}));

// recharts needs layout; stub it out so we test our own behaviour.
vi.mock('recharts', async () => {
  const Box = ({ children }) => <div>{children}</div>;
  return { ...(await import('../charts/chartMock.jsx')).chartMock(), PieChart: Box, Pie: Box, Cell: Box };
});

let mockRole = 'staff';
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'ทดสอบ', role: mockRole } }) }));

const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const NOW = Date.now();

let summary;
let week;
let sensors;
let rooms;

beforeEach(() => {
  mockRole = 'staff';
  rooms = [{ id: 1, name: 'ITSC Corner Co-Working' }];
  summary = { avgTemp: 24.5, onlineSensors: 2, totalSensors: 3, inRangePct24h: 90, openIncidents: 1, lastUpdate: NOW, tempMin: 18, tempMax: 26 };
  week = { from: NOW - 7 * 86400000, to: NOW, inRangePct7d: 91.5, coveragePct: 99, incomplete: false, incidentsOpened: 5, incidentsStillOpen: 2, topAc: [{ acId: 2, code: 'AC-2', name: 'แอร์หน้าห้อง', count: 3 }, { acId: 1, code: 'AC-1', name: null, count: 1 }] };
  sensors = [
    { sensorId: 1, name: 'โต๊ะกลาง', roomId: 1, state: 'active', x_m: 6, y_m: 3, ts: NOW, temp: 27.0, humidity: 50, battery: 88, rssi: -70, online: true, inRange: false },
    { sensorId: 2, name: 'ประตู', roomId: 1, state: 'active', x_m: 12, y_m: 3, ts: NOW, temp: 24.0, humidity: 50, battery: 80, rssi: -70, online: true, inRange: true },
    { sensorId: 3, name: 'มุมห้อง', roomId: 1, state: 'active', x_m: 18, y_m: 3, ts: NOW - 999999, temp: 23.0, humidity: 50, battery: 70, rssi: -70, online: false, inRange: true },
  ];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === '/api/rooms') return typeof rooms === 'function' ? rooms() : json({ rooms });
    if (url === '/api/settings/public') return json({ temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/readings/latest')) return json({ sensors });
    if (url.startsWith('/api/dashboard/summary')) return json(summary);
    if (url.startsWith('/api/dashboard/week')) return json(week);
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
  expect(screen.getByText('เหตุการณ์ที่ยังไม่ปิด')).toBeInTheDocument();
  expect(screen.getByText('อัปเดตล่าสุด')).toBeInTheDocument();
});

test('status bar on top says it in one line, worst first (the sensors themselves are only in the cards)', async () => {
  render(<DashboardPage />);
  const bar = await screen.findByTestId('status-bar');
  expect(bar).toHaveTextContent('1 เซนเซอร์นอกเกณฑ์ · 1 เซนเซอร์ออฟไลน์');
  expect(bar).toHaveAttribute('data-tone', 'danger');
  // the same sensor is not repeated by name in a banner: the cards below carry the details
  expect(bar).not.toHaveTextContent('โต๊ะกลาง');
  expect(bar).not.toHaveTextContent('มุมห้อง');
  expect(screen.getAllByText('มุมห้อง')).toHaveLength(2); // card heading + the (collapsed) latest-values table, not a third time
});

test('status bar: staff/admin are told where to press แจ้งช่าง, viewers are not', async () => {
  const { unmount } = render(<DashboardPage />);
  const bar = await screen.findByTestId('status-bar');
  expect(bar).toHaveTextContent('กดแจ้งช่างได้ที่');
  expect(within(bar).getByRole('link', { name: 'เหตุการณ์' })).toHaveAttribute('href', '/incidents?state=active');
  unmount();
  mockRole = 'viewer';
  render(<DashboardPage />);
  const vbar = await screen.findByTestId('status-bar');
  expect(vbar).toHaveTextContent('1 เซนเซอร์นอกเกณฑ์');
  expect(vbar.textContent).not.toContain('แจ้งช่าง');
  expect(within(vbar).getByRole('link', { name: 'เหตุการณ์' })).toBeInTheDocument();
});

test('status bar: all sensors offline for days says ข้อมูลเก่า', async () => {
  const old = NOW - 6 * 86400000;
  sensors = sensors.map((s) => ({ ...s, online: false, ts: old }));
  render(<DashboardPage />);
  expect(await screen.findByTestId('status-bar')).toHaveTextContent('ทุกเซนเซอร์ออฟไลน์ · ข้อมูลเก่า 6 วัน');
});

test('the latest-values table repeats the cards, so it is collapsed by default', async () => {
  render(<DashboardPage />);
  await screen.findByRole('heading', { name: 'โต๊ะกลาง' });
  const details = screen.getByText(/ตารางค่าล่าสุด/).closest('details');
  expect(details).not.toHaveAttribute('open');
  expect(within(details).getByRole('table')).toBeInTheDocument();
});

test('g5-sim-mac: the collapsed latest-values table marks a simulated sensor too, not only the card', async () => {
  sensors[0] = { ...sensors[0], simulated: true };
  render(<DashboardPage />);
  await screen.findByRole('heading', { name: /โต๊ะกลาง/ });
  const table = screen.getByText(/ตารางค่าล่าสุด/).closest('details').querySelector('table');
  const row = within(table).getByText('โต๊ะกลาง').closest('tr');
  expect(within(row).getByTestId('sim-badge')).toHaveTextContent('จำลอง');
  const other = within(table).getByText('ประตู').closest('tr');
  expect(within(other).queryByTestId('sim-badge')).toBeNull();
});

test('sensor cards are ordered out-of-range, offline, then normal; normal shows ในเกณฑ์', async () => {
  render(<DashboardPage />);
  await screen.findByRole('heading', { name: 'โต๊ะกลาง' });
  const names = screen.getAllByTestId('sensor-card').map((c) => within(c).getByRole('heading').textContent);
  expect(names).toEqual(['โต๊ะกลาง', 'มุมห้อง', 'ประตู']);
  const normal = screen.getAllByTestId('sensor-card')[2];
  expect(within(normal).getByText('ในเกณฑ์')).toBeInTheDocument();
  expect(within(normal).getByText(/อ่านล่าสุด/)).toBeInTheDocument();
});

test('every sensor fine but incidents still open: no yellow bar repeating the KPI, never a green ศูนย์ปกติ next to a red KPI', async () => {
  sensors = sensors.map((s) => ({ ...s, online: true, inRange: true }));
  summary = { ...summary, openIncidents: 3 };
  render(<DashboardPage />);
  const kpi = (await screen.findByText('เหตุการณ์ที่ยังไม่ปิด')).closest('[data-testid="kpi"]');
  expect(kpi).toHaveTextContent('3');
  expect(screen.queryByTestId('status-bar')).toBeNull();
  expect(screen.queryByText('ศูนย์ปกติ')).toBeNull();
  expect(screen.queryByText('มีเหตุการณ์ยังไม่ปิด')).toBeNull();
});

test('all normal shows a green all-clear message', async () => {
  sensors = sensors.map((s) => ({ ...s, online: true, inRange: true }));
  summary = { ...summary, openIncidents: 0 };
  render(<DashboardPage />);
  const bar = await screen.findByTestId('status-bar');
  expect(bar).toHaveTextContent('ศูนย์ปกติ');
  expect(bar).toHaveAttribute('data-tone', 'ok');
  expect(bar.textContent).not.toContain('แจ้งช่าง');
});

test('shows the in-range threshold from settings', async () => {
  render(<DashboardPage />);
  expect(await screen.findByText('เกณฑ์ 18.0–26.0 °C')).toBeInTheDocument();
});

test('open incidents KPI links to the incidents page and is highlighted', async () => {
  render(<DashboardPage />);
  const kpi = (await screen.findByText('เหตุการณ์ที่ยังไม่ปิด')).closest('[data-testid="kpi"]');
  await within(kpi).findByText('1');
  // the link lists exactly what the card counts: open + แจ้งช่างแล้ว, this centre only
  expect(within(kpi).getByRole('link').getAttribute('href')).toMatch(/^\/incidents\?state=active&roomId=\d+$/);
  expect(kpi).toHaveAttribute('data-tone', 'danger');
});

test('shows a loading state before data arrives, not ไม่มีข้อมูล', async () => {
  rooms = () => new Promise(() => {});
  render(<DashboardPage />);
  expect(screen.getByText('กำลังโหลด...')).toBeInTheDocument();
});

test('a failed load shows an error with retry', async () => {
  rooms = () => ({ ok: false, status: 500, json: async () => ({}) });
  render(<DashboardPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('โหลดข้อมูลไม่สำเร็จ');
  expect(screen.getByRole('button', { name: 'ลองใหม่' })).toBeInTheDocument();
});

test('no rooms yet explains what to do', async () => {
  rooms = [];
  render(<DashboardPage />);
  expect(await screen.findByText('ยังไม่มีศูนย์')).toBeInTheDocument();
});

test('week card: 7-day in-range %, incident counts linking to the incidents page, top AC', async () => {
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  expect(await within(card).findByText('91.5%')).toBeInTheDocument();
  expect(within(card).queryByRole('note')).not.toBeInTheDocument();
  const link = within(card).getByRole('link', { name: /5/ });
  expect(link.getAttribute('href')).toBe(`/incidents?roomId=1&from=${NOW - 7 * 86400000}&state=all`);
  expect(card).toHaveTextContent('ยังไม่ปิดบางรายการ');
  expect(card.textContent).not.toMatch(/ยังไม่ปิด 2/); // the open count is on the KPI card, once
  expect(card).toHaveTextContent('แอร์หน้าห้อง (AC-2)'); // the name first, the code in brackets
  expect(card).not.toHaveTextContent('null');
  expect(card).toHaveTextContent('3 ครั้ง');
  expect(card).toHaveTextContent('AC-1');
  // AC values never show a confidence
  expect(card.textContent).not.toMatch(/ความมั่นใจ|confidence/i);
});

test('week card: incomplete data shows a note; no data shows ไม่มีข้อมูล and AC ไม่มี', async () => {
  week = { ...week, inRangePct7d: null, coveragePct: 0, incomplete: true, incidentsOpened: 0, incidentsStillOpen: 0, topAc: [] };
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  await within(card).findByText('ยังไม่มีเหตุการณ์ของแอร์');
  expect(within(card).getAllByText('ไม่มีข้อมูล').length).toBeGreaterThan(0);
  // one line says it: not three (ไม่มีข้อมูล + ความครบถ้วน 0% + ข้อมูลไม่ครบ all meaning the same)
  expect(within(card).queryByRole('note')).not.toBeInTheDocument();
  expect(card.textContent).not.toContain('ยังไม่มีข้อมูลใน 7 วันล่าสุด');
  expect(card.textContent).not.toContain('ความครบถ้วน');
  expect(card.textContent).not.toContain('ข้อมูลไม่ครบ');
  expect(card.textContent).not.toContain('0.0%');
  expect(within(card).queryByRole('link')).not.toBeInTheDocument();
});

test('g4 week card: sensor incidents but none on an AC → the AC cell says "no AC incidents", never a bare "no incidents" next to "1 ครั้ง"', async () => {
  week = { ...week, incidentsOpened: 1, incidentsStillOpen: 1, topAc: [] };
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  await within(card).findByText('ยังไม่มีเหตุการณ์ของแอร์');
  expect(within(card).queryByText('ยังไม่มีเหตุการณ์')).not.toBeInTheDocument();
});

test('week card: partial data keeps the percentage but warns', async () => {
  week = { ...week, coveragePct: 60, incomplete: true };
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  expect(await within(card).findByText('91.5%')).toBeInTheDocument();
  expect(within(card).getByRole('note')).toHaveTextContent('ข้อมูลไม่ครบ');
  expect(card).toHaveTextContent('ความครบถ้วนของข้อมูล 60%'); // the coverage is always shown
  // the reason is not asserted: a newly installed sensor looks the same as an offline one
  expect(within(card).getByRole('note').textContent).not.toMatch(/ออฟไลน์/);
});

test('week card: coverage below 50% shows ข้อมูลไม่พอ as the main text and the in-range % only small', async () => {
  week = { ...week, inRangePct7d: 100, coveragePct: 4.2, incomplete: true, coverageMinPct: 50 };
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  expect(await within(card).findByText('ข้อมูลไม่พอ (ครบ 4%)')).toBeInTheDocument();
  expect(card.textContent).not.toContain('ความครบถ้วนของข้อมูล'); // the coverage is already in the main line: shown once
  const small = within(card).getByText('ในเกณฑ์ 100.0%');
  expect(small.className).toContain('text-xs');
  expect(within(card).queryByText('100.0%')).not.toBeInTheDocument(); // never the big figure
});

test('week card: the threshold comes from the server (coverageMinPct), the figure shows once coverage reaches it', async () => {
  week = { ...week, inRangePct7d: 80, coveragePct: 40, incomplete: true, coverageMinPct: 30 };
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  expect(await within(card).findByText('80.0%')).toBeInTheDocument();
  expect(card.textContent).not.toContain('ข้อมูลไม่พอ');
  expect(card).toHaveTextContent('ความครบถ้วนของข้อมูล 40%');
});

test('24 h pie: low coverage replaces the chart with ข้อมูลไม่พอ (ครบ N%)', async () => {
  summary = { ...summary, inRangePct24h: 100, coveragePct24h: 8, coverageMinPct: 50, enoughData: false };
  render(<DashboardPage />);
  const section = (await screen.findByRole('heading', { name: /สัดส่วนเวลาที่อยู่ในเกณฑ์/ })).closest('section');
  expect(await within(section).findByText('ข้อมูลไม่พอ (ครบ 8%)')).toBeInTheDocument();
  expect(within(section).getByText('ในเกณฑ์ 100.0%')).toBeInTheDocument();
  expect(section.textContent).not.toContain('ความครบถ้วนของข้อมูล'); // shown once, in the main line
});

test('24 h pie / week card: data under 1% reads ครบ <1%, not 0%', async () => {
  summary = { ...summary, inRangePct24h: 100, coveragePct24h: 0.3, coverageMinPct: 50, enoughData: false };
  week = { ...week, inRangePct7d: 100, coveragePct: 0.2, incomplete: true, coverageMinPct: 50 };
  render(<DashboardPage />);
  const section = (await screen.findByRole('heading', { name: /สัดส่วนเวลาที่อยู่ในเกณฑ์/ })).closest('section');
  expect(await within(section).findByText('ข้อมูลไม่พอ (ครบ <1%)')).toBeInTheDocument();
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  expect(await within(card).findByText('ข้อมูลไม่พอ (ครบ <1%)')).toBeInTheDocument();
  expect(document.body.textContent).not.toContain('ครบ 0%');
});

test('week card: zero incidents shows 0 ครั้ง without the "ปิดครบแล้ว" line', async () => {
  week = { ...week, incidentsOpened: 0, incidentsStillOpen: 0, topAc: [] };
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  expect(await within(card).findByText('0 ครั้ง')).toBeInTheDocument();
  expect(card).not.toHaveTextContent('ปิดครบแล้ว');
});

test('week card: all incidents closed says ปิดครบแล้ว', async () => {
  week = { ...week, incidentsOpened: 3, incidentsStillOpen: 0 };
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  expect(await within(card).findByText('ปิดครบแล้ว')).toBeInTheDocument();
});

test('week card: a failed request shows an error instead of loading forever', async () => {
  const base = fetch.getMockImplementation();
  fetch.mockImplementation(async (url) => {
    if (String(url).startsWith('/api/dashboard/week')) return { ok: false, status: 500, json: async () => ({}), text: async () => '{}' };
    return base(url);
  });
  render(<DashboardPage />);
  const card = (await screen.findByRole('heading', { name: '7 วันล่าสุด' })).closest('[data-testid="week-card"]');
  expect(await within(card).findByText('โหลดสรุป 7 วันไม่สำเร็จ')).toBeInTheDocument();
  expect(card).not.toHaveTextContent('กำลังโหลด');
});

test('week card: refreshes every 5 minutes, not every minute like the summary', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    render(<DashboardPage />);
    await screen.findByText('91.5%');
    const count = (prefix) => fetch.mock.calls.filter((c) => String(c[0]).startsWith(prefix)).length;
    expect(count('/api/dashboard/week')).toBe(1);
    const summaries = count('/api/dashboard/summary');
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
    expect(count('/api/dashboard/summary')).toBeGreaterThan(summaries);
    expect(count('/api/dashboard/week')).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
    expect(count('/api/dashboard/week')).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

test('g4 pie: a centre whose only "missing" sensors are brand new (never reported) is not "มีเซนเซอร์ออฟไลน์"', async () => {
  sensors = sensors.slice(0, 2).concat([{ sensorId: 3, name: 'ตัวใหม่', roomId: 1, state: 'active', x_m: 18, y_m: 3, ts: null, temp: null, humidity: null, battery: null, rssi: null, online: false, neverReported: true, inRange: null }]);
  render(<DashboardPage />);
  await screen.findByRole('heading', { name: 'ตัวใหม่' });
  expect(screen.queryByText(/มีเซนเซอร์ออฟไลน์/)).not.toBeInTheDocument();
});

test('g4 pie: a really offline sensor still shows the incomplete-data note', async () => {
  render(<DashboardPage />);
  expect(await screen.findByText(/มีเซนเซอร์ออฟไลน์/)).toBeInTheDocument();
});

test('g4 "อัปเดตล่าสุด" shows the time once: the time as the value, only the date as the hint', async () => {
  render(<DashboardPage />);
  const kpi = (await screen.findByText('อัปเดตล่าสุด')).closest('[data-testid="kpi"]');
  const time = formatTime(NOW);
  expect(kpi.textContent.split(time).length - 1).toBe(1);
  expect(kpi.textContent).toMatch(/\d+ \S+ 25\d\d/); // Thai short date, no clock
});

test('g4 the open-incident count is written once on the overview (KPI card), not in the bar or the week card', async () => {
  render(<DashboardPage />);
  await screen.findByText('อัปเดตล่าสุด');
  const bar = screen.getByTestId('status-bar');
  expect(bar.textContent).not.toMatch(/\d+ รายการ/);
  const kpi = screen.getByText('เหตุการณ์ที่ยังไม่ปิด').closest('[data-testid="kpi"]');
  expect(kpi).toHaveTextContent('1');
});

test('g9: the trend chart can be zoomed and shows the allowed-range band from the settings', async () => {
  const MIN = 60_000;
  fetch.mockImplementation(async (url) => {
    if (url === '/api/rooms') return json({ rooms: [{ id: 1, name: 'ห้อง 1', hours: [] }] });
    if (url === '/api/settings/public') return json({ temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/readings/latest')) return json({ sensors });
    if (url.startsWith('/api/dashboard/summary')) return json(summary);
    if (url.startsWith('/api/dashboard/week')) return json(week);
    if (url.startsWith('/api/readings/history')) return json({ bucket: '1m', series: [{ sensorId: 1, points: Array.from({ length: 60 }, (_, i) => ({ ts: NOW - (60 - i) * MIN, avg: 24, min: 24, max: 24 })) }] });
    throw new Error(`unexpected ${url}`);
  });
  render(<DashboardPage />);
  const chart = await screen.findByTestId('zoomable-chart');
  expect(within(chart).getByText(/ลากบนกราฟเพื่อซูมเข้า/)).toBeInTheDocument();
  expect(within(chart).getByLabelText('เริ่มต้นช่วงที่ดู')).toBeInTheDocument();
  await waitFor(() => expect(within(chart).getByRole('list', { name: 'คำอธิบายกราฟ' })).toHaveTextContent('ช่วงที่ยอมรับได้ 18.0–26.0 °C'));
});
