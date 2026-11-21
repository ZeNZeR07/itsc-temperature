import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HistoryPage from './HistoryPage.jsx';
import { pickDate, dateValue } from '../test-utils/pickDate.js';

let authUser;
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: authUser }) }));
vi.mock('recharts', () => {
  const Box = ({ children }) => <div>{children}</div>;
  const Chart = ({ data, children }) => <div data-testid="chart" data-rows={data.length} data-json={JSON.stringify(data)}>{children}</div>;
  const Line = ({ dataKey, connectNulls }) => <i data-testid="line" data-key={dataKey} data-connect-nulls={String(!!connectNulls)} />;
  return { ResponsiveContainer: Box, LineChart: Chart, Line, XAxis: Box, YAxis: Box, Tooltip: Box, CartesianGrid: Box, ReferenceLine: Box, Legend: Box };
});

const res = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];

function points(n, temp) {
  const base = Date.UTC(2026, 10, 3, 3, 0);
  return Array.from({ length: n }, (_, i) => ({ ts: base + i * 60000, avg: temp(i), min: temp(i), max: temp(i) }));
}

beforeEach(() => {
  calls.length = 0;
  authUser = { role: 'staff' };
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    calls.push(url);
    if (url === '/api/rooms') return res({ rooms: [{ id: 1, name: 'ห้อง 1' }] });
    if (url === '/api/sensors') return res({ sensors: [
      { id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active' },
      { id: 2, name: 'ประตู', room_id: 1, state: 'active' },
    ] });
    if (url === '/api/settings/public') return res({ temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/readings/history')) {
      // sensor 1: 120 rows alternating in/out of range; sensor 2 none
      return res({ bucket: '1m', series: [{ sensorId: 1, points: points(120, (i) => (i % 2 ? 28 : 24)) }] });
    }
    return res({});
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('table paginates at 50 rows per page', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(51); // header + 50
  await user.click(screen.getByRole('button', { name: 'หน้าถัดไป' }));
  expect(screen.getByText('หน้า 2/3')).toBeInTheDocument();
});

test('g5-sim-mac: the sensor column marks a simulated sensor like the checkbox does', async () => {
  const base = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn(async (url, ...rest) => {
    if (url === '/api/sensors') return res({ sensors: [
      { id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active', simulated: true },
      { id: 2, name: 'ประตู', room_id: 1, state: 'active' },
    ] });
    return base(url, ...rest);
  }));
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  const firstRow = within(screen.getByRole('table')).getAllByRole('row')[1];
  expect(within(firstRow).getByTestId('sim-badge')).toHaveTextContent('จำลอง');
});

test('status filter keeps only out-of-range rows', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'out');
  expect(await screen.findByText('หน้า 1/2')).toBeInTheDocument(); // 60 rows -> 2 pages
  const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
  expect(rows.every((r) => r.textContent.includes('นอกเกณฑ์'))).toBe(true);
});

test('staff sees export buttons', async () => {
  render(<HistoryPage />);
  const pdf = await screen.findByRole('link', { name: 'ส่งออก PDF' });
  const csv = screen.getByRole('link', { name: 'ส่งออก CSV' });
  expect(csv.getAttribute('href')).toMatch(/^\/api\/reports\/readings\.csv\?/);
  expect(pdf.getAttribute('href')).toMatch(/^\/api\/reports\/summary\.pdf\?roomId=1/);
});

test('start date after end date shows a Thai error next to the field and does not query', async () => {
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  const before = calls.filter((u) => u.startsWith('/api/readings/history')).length;
  await pickDate('วันที่เริ่ม', '2027-01-02');
  await pickDate('วันที่สิ้นสุด', '2027-01-01');
  expect(await screen.findByText('วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด')).toBeInTheDocument();
  expect(screen.getByLabelText('วันที่เริ่ม')).toHaveAttribute('aria-invalid', 'true');
  expect(calls.filter((u) => u.startsWith('/api/readings/history')).length).toBe(before);
});

test('date fields are Thai pickers: "9 พ.ย. 2569", not the browser mm/dd/yyyy input', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T05:00:00Z'));
  try {
    render(<HistoryPage />);
    expect(screen.getByLabelText('วันที่สิ้นสุด')).toHaveTextContent('9 พ.ย. 2569');
    expect(screen.getByLabelText('วันที่เริ่ม')).toHaveTextContent('8 พ.ย. 2569');
    expect(document.querySelector('input[type="date"]')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test('history is queried with Asia/Bangkok day boundaries of the picked dates', async () => {
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  await pickDate('วันที่เริ่ม', '2026-11-01');
  await pickDate('วันที่สิ้นสุด', '2026-11-03');
  const q = new URL(calls.filter((u) => u.startsWith('/api/readings/history')).at(-1), 'http://x').searchParams;
  expect(Number(q.get('from'))).toBe(Date.parse('2026-10-31T17:00:00Z'));
  expect(Number(q.get('to'))).toBe(Date.parse('2026-11-03T16:59:59.999Z'));
});

test('the selected range is repeated in Thai (Buddhist year)', async () => {
  render(<HistoryPage />);
  await pickDate('วันที่เริ่ม', '2026-11-01');
  await pickDate('วันที่สิ้นสุด', '2026-11-03');
  expect(await screen.findByText('ช่วงที่เลือก: 1 พ.ย. 2569 – 3 พ.ย. 2569 (3 วัน)')).toBeInTheDocument();
});

test('PDF over 92 days is disabled with the reason instead of disappearing', async () => {
  render(<HistoryPage />);
  await pickDate('วันที่เริ่ม', '2026-01-01');
  await pickDate('วันที่สิ้นสุด', '2026-06-01');
  expect(await screen.findByRole('button', { name: 'ส่งออก PDF' })).toBeDisabled();
  expect(screen.getByText('PDF ส่งออกได้ครั้งละไม่เกิน 92 วัน')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'ส่งออก PDF' })).not.toBeInTheDocument();
});

test('shows a loading state while history loads', async () => {
  fetch.mockImplementation(async (url) => {
    if (url.startsWith('/api/readings/history')) return new Promise(() => {});
    if (url === '/api/rooms') return res({ rooms: [{ id: 1, name: 'ห้อง 1' }] });
    if (url === '/api/sensors') return res({ sensors: [{ id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active' }] });
    return res({});
  });
  render(<HistoryPage />);
  expect(await screen.findByText('กำลังโหลด...')).toBeInTheDocument();
});

test('out-of-range rows carry a red status badge', async () => {
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  const badges = within(screen.getByRole('table')).getAllByText('นอกเกณฑ์');
  expect(badges[0]).toHaveAttribute('data-tone', 'danger');
});

test('viewer sees the same export buttons as staff', async () => {
  authUser = { role: 'viewer' };
  render(<HistoryPage />);
  const pdf = await screen.findByRole('link', { name: 'ส่งออก PDF' });
  const csv = screen.getByRole('link', { name: 'ส่งออก CSV' });
  expect(csv.getAttribute('href')).toMatch(/^\/api\/reports\/readings\.csv\?/);
  expect(pdf.getAttribute('href')).toMatch(/^\/api\/reports\/summary\.pdf\?roomId=1/);
});

test('chart follows the status filter like the table', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  expect(screen.getByTestId('chart')).toHaveAttribute('data-rows', '120');
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'out');
  expect(await screen.findByText('หน้า 1/2')).toBeInTheDocument();
  expect(screen.getByTestId('chart')).toHaveAttribute('data-rows', '60');
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'in');
  expect(screen.getByTestId('chart')).toHaveAttribute('data-rows', '60');
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'all');
  expect(screen.getByTestId('chart')).toHaveAttribute('data-rows', '120');
});

test('quick range buttons set the two date fields (Asia/Bangkok)', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-08T05:00:00Z')); // 12:00 in Bangkok
  try {
    const user = userEvent.setup();
    render(<HistoryPage />);
    const dates = () => [dateValue('วันที่เริ่ม'), dateValue('วันที่สิ้นสุด')];
    await user.click(screen.getByRole('button', { name: 'วันนี้' }));
    expect(dates()).toEqual(['2026-11-08', '2026-11-08']);
    await user.click(screen.getByRole('button', { name: 'เมื่อวาน' }));
    expect(dates()).toEqual(['2026-11-07', '2026-11-07']);
    await user.click(screen.getByRole('button', { name: '7 วัน' }));
    expect(dates()).toEqual(['2026-11-02', '2026-11-08']);
    await user.click(screen.getByRole('button', { name: '30 วัน' }));
    expect(dates()).toEqual(['2026-10-10', '2026-11-08']);
  } finally {
    vi.useRealTimers();
  }
});

test('quick range reloads history for the new range', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  const before = calls.filter((u) => u.startsWith('/api/readings/history')).length;
  await user.click(screen.getByRole('button', { name: '30 วัน' }));
  await screen.findByText(/\(30 วัน\)/);
  expect(calls.filter((u) => u.startsWith('/api/readings/history')).length).toBeGreaterThan(before);
});

test('sensor filter shows "ทั้งหมด" checked by default and picking a sensor unchecks it', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  const all = await screen.findByRole('checkbox', { name: 'ทั้งหมด' });
  expect(all).toBeChecked();
  await user.click(screen.getByRole('checkbox', { name: 'โต๊ะกลาง' }));
  expect(all).not.toBeChecked();
  await user.click(all);
  expect(all).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'โต๊ะกลาง' })).not.toBeChecked();
});

test('chart lines only bridge gaps when the status filter is off', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  expect(screen.getAllByTestId('line')[0]).toHaveAttribute('data-connect-nulls', 'true');
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'out');
  expect(screen.getAllByTestId('line')[0]).toHaveAttribute('data-connect-nulls', 'false');
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'all');
  expect(screen.getAllByTestId('line')[0]).toHaveAttribute('data-connect-nulls', 'true');
});

test('a note says the chart shows only the filtered status, and is hidden for "ทั้งหมด"', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  expect(screen.queryByText(/ตามตัวกรองสถานะ/)).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'out');
  expect(await screen.findByText('กราฟแสดงเฉพาะค่าที่นอกเกณฑ์ตามตัวกรองสถานะ')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'in');
  expect(await screen.findByText('กราฟแสดงเฉพาะค่าที่ในเกณฑ์ตามตัวกรองสถานะ')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'all');
  expect(screen.queryByText(/ตามตัวกรองสถานะ/)).not.toBeInTheDocument();
});

test('multi-sensor chart keeps only the sensor values matching the status at a shared timestamp', async () => {
  const ts = Date.UTC(2026, 10, 3, 3, 0);
  const pt = (avg) => ({ ts, avg, min: avg, max: avg });
  fetch.mockImplementation(async (url) => {
    if (url === '/api/rooms') return res({ rooms: [{ id: 1, name: 'ห้อง 1' }] });
    if (url === '/api/sensors') return res({ sensors: [
      { id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active' },
      { id: 2, name: 'ประตู', room_id: 1, state: 'active' },
    ] });
    if (url === '/api/settings/public') return res({ temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/readings/history')) {
      return res({ bucket: '1m', series: [{ sensorId: 1, points: [pt(24)] }, { sensorId: 2, points: [pt(28)] }] });
    }
    return res({});
  });
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByTestId('chart');
  const data = () => JSON.parse(screen.getByTestId('chart').getAttribute('data-json'));
  expect(data()).toEqual([{ ts, s1: 24, s2: 28 }]);
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'out');
  expect(data()).toEqual([{ ts, s2: 28 }]);
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'in');
  expect(data()).toEqual([{ ts, s1: 24 }]);
});

test('the quick range matching the current dates is marked pressed', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-08T05:00:00Z'));
  try {
    const user = userEvent.setup();
    render(<HistoryPage />);
    // default is yesterday -> today: no quick range matches
    for (const n of ['วันนี้', 'เมื่อวาน', '7 วัน', '30 วัน']) {
      expect(screen.getByRole('button', { name: n })).toHaveAttribute('aria-pressed', 'false');
    }
    await user.click(screen.getByRole('button', { name: '7 วัน' }));
    expect(screen.getByRole('button', { name: '7 วัน' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '30 วัน' })).toHaveAttribute('aria-pressed', 'false');
    await pickDate('วันที่เริ่ม', '2026-11-01', user);
    expect(screen.getByRole('button', { name: '7 วัน' })).toHaveAttribute('aria-pressed', 'false');
  } finally {
    vi.useRealTimers();
  }
});

test('the filter calls the entity ศูนย์ like the rest of the app', async () => {
  render(<HistoryPage />);
  expect(await screen.findByLabelText('ศูนย์')).toBeInTheDocument();
  expect(screen.queryByLabelText('ห้อง')).not.toBeInTheDocument();
});

test('an empty range shows the "no data" message once, without an empty table header', async () => {
  fetch.mockImplementation(async (url) => {
    if (url === '/api/rooms') return res({ rooms: [{ id: 1, name: 'ห้อง 1' }] });
    if (url === '/api/sensors') return res({ sensors: [{ id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active' }] });
    if (url === '/api/settings/public') return res({ temp_min: 18, temp_max: 26 });
    return res({ bucket: '1m', series: [] });
  });
  render(<HistoryPage />);
  await screen.findAllByText('ยังไม่มีข้อมูลในช่วงที่เลือก');
  expect(screen.getAllByText('ยังไม่มีข้อมูลในช่วงที่เลือก')).toHaveLength(1);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});

test('g5 P19: the export button says "กำลังเตรียมไฟล์…" while the file is made, then saves it', async () => {
  const user = userEvent.setup();
  let release;
  const gate = new Promise((r) => { release = r; });
  const base = fetch.getMockImplementation();
  const saved = [];
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function fake() { saved.push(this.download); });
  fetch.mockImplementation(async (url, init) => {
    if (url.startsWith('/api/reports/readings.csv')) {
      await gate;
      return { ok: true, status: 200, headers: { get: () => 'attachment; filename="readings-1-2.csv"' }, blob: async () => new Blob(['x']) };
    }
    return base(url, init);
  });
  render(<HistoryPage />);
  const csv = await screen.findByRole('link', { name: 'ส่งออก CSV' });
  await user.click(csv);
  const busy = await screen.findByRole('link', { name: 'กำลังเตรียมไฟล์…' });
  expect(busy).toHaveAttribute('aria-busy', 'true');
  // review fix: the longer busy label must not widen the button (the PDF button next to it would move)
  expect(busy.className).toMatch(/min-w-\[/);
  expect(screen.getByRole('link', { name: 'ส่งออก PDF' }).className).toMatch(/min-w-\[/);
  expect(screen.getByRole('link', { name: 'ส่งออก PDF' })).toHaveAttribute('aria-disabled', 'true');
  release();
  expect(await screen.findByRole('link', { name: 'ส่งออก CSV' })).not.toHaveAttribute('aria-busy');
  expect(saved).toEqual(['readings-1-2.csv']);
  click.mockRestore();
});

test('g5 P19: a refused export is explained in Thai, not shown as raw JSON', async () => {
  const user = userEvent.setup();
  const base = fetch.getMockImplementation();
  fetch.mockImplementation(async (url, init) => (url.startsWith('/api/reports/summary.pdf')
    ? { ok: false, status: 403, headers: { get: () => null }, json: async () => ({ error: 'forbidden' }) }
    : base(url, init)));
  render(<HistoryPage />);
  await user.click(await screen.findByRole('link', { name: 'ส่งออก PDF' }));
  expect(await screen.findByText('ส่งออกไฟล์ไม่สำเร็จ: ไม่มีสิทธิ์ดำเนินการ')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'ส่งออก PDF' })).not.toHaveAttribute('aria-busy');
});

test('g5 P15: the greyed export buttons say why', async () => {
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  await pickDate('วันที่เริ่ม', '2027-01-02');
  await pickDate('วันที่สิ้นสุด', '2027-01-01');
  expect(await screen.findByRole('button', { name: 'ส่งออก CSV' })).toHaveAttribute('title', 'วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด');
  expect(screen.getByRole('button', { name: 'ส่งออก PDF' })).toHaveAttribute('title', 'วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด');
});

test('g3 the value choice defaults to calibrated and queries/exports raw sensor values when switched', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  const choice = screen.getByLabelText('ค่าที่แสดง');
  expect(choice).toHaveValue('calibrated');
  expect(within(choice).getAllByRole('option').map((o) => o.textContent)).toEqual(['ค่าหลังสอบเทียบ (ค่าเริ่มต้น)', 'ค่าดิบจากเซนเซอร์']);
  expect(calls.filter((u) => u.startsWith('/api/readings/history')).every((u) => !u.includes('values='))).toBe(true);
  expect(screen.getByRole('link', { name: 'ส่งออก CSV' }).getAttribute('href')).not.toContain('values=');
  expect(screen.queryByText(/ค่าดิบ.*เก็บ/)).not.toBeInTheDocument();
  await user.selectOptions(choice, 'raw');
  await vi.waitFor(() => expect(calls.some((u) => u.startsWith('/api/readings/history') && u.includes('values=raw'))).toBe(true));
  expect(screen.getByRole('link', { name: 'ส่งออก CSV' }).getAttribute('href')).toContain('values=raw');
  expect(screen.getByRole('link', { name: 'ส่งออก PDF' }).getAttribute('href')).not.toContain('values='); // reports stay calibrated
  expect(screen.getByText(/ค่าดิบจากเซนเซอร์ก่อนปรับค่า.*นาทีที่ไม่มีค่าดิบเก็บไว้จะแสดงเป็นไม่มีข้อมูล/)).toBeInTheDocument();
});

test('g3 raw mode with nothing to show explains that no raw values are kept for that period', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  fetch.mockImplementation(async (url) => {
    if (url.startsWith('/api/readings/history')) return res({ bucket: '1m', values: 'raw', series: [{ sensorId: 1, points: [] }] });
    if (url === '/api/rooms') return res({ rooms: [{ id: 1, name: 'ห้อง 1' }] });
    if (url === '/api/sensors') return res({ sensors: [{ id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active' }] });
    return res({ temp_min: 18, temp_max: 26 });
  });
  await user.selectOptions(screen.getByLabelText('ค่าที่แสดง'), 'raw');
  expect(await screen.findByText('ยังไม่มีข้อมูลในช่วงที่เลือก')).toBeInTheDocument();
  expect(screen.getByText(/ช่วงนี้ไม่มีค่าดิบเก็บไว้/)).toBeInTheDocument();
});

test('g3 raw mode: the status filter and column are off (status is judged on calibrated values), headers and chart say raw', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  // calibrated mode: filter + status column exist, headers plain
  expect(screen.getByLabelText('สถานะ')).toBeEnabled();
  expect(within(screen.getByRole('table')).getByRole('columnheader', { name: 'สถานะ' })).toBeInTheDocument();
  expect(screen.queryByText('ค่าดิบจากเซนเซอร์', { selector: 'p, span' })).not.toBeInTheDocument();
  // pick a status filter first, then go raw: the filter must stop applying
  await user.selectOptions(screen.getByLabelText('สถานะ'), 'out');
  await screen.findByText('หน้า 1/2');
  await user.selectOptions(screen.getByLabelText('ค่าที่แสดง'), 'raw');
  await screen.findByText('หน้า 1/3'); // all 120 rows again, not only out-of-range ones
  const status = screen.getByLabelText('สถานะ');
  expect(status).toBeDisabled();
  expect(screen.getByText('สถานะดูได้เฉพาะค่าหลังสอบเทียบ')).toBeInTheDocument();
  const table = screen.getByRole('table');
  expect(within(table).queryByRole('columnheader', { name: 'สถานะ' })).not.toBeInTheDocument();
  expect(table.textContent).not.toMatch(/นอกเกณฑ์|ในเกณฑ์/);
  expect(within(table).getByRole('columnheader', { name: 'เฉลี่ย (ค่าดิบ)' })).toBeInTheDocument();
  expect(within(table).getByRole('columnheader', { name: 'ต่ำสุด (ค่าดิบ)' })).toBeInTheDocument();
  expect(within(table).getByRole('columnheader', { name: 'สูงสุด (ค่าดิบ)' })).toBeInTheDocument();
  expect(within(table).getAllByRole('row')[1].querySelector('td[data-label="เฉลี่ย (ค่าดิบ)"]')).not.toBeNull();
  expect(screen.getByTestId('chart-values-label')).toHaveTextContent('ค่าดิบจากเซนเซอร์');
  // back to calibrated: everything returns
  await user.selectOptions(screen.getByLabelText('ค่าที่แสดง'), 'calibrated');
  expect(screen.getByLabelText('สถานะ')).toBeEnabled();
  expect(within(screen.getByRole('table')).getByRole('columnheader', { name: 'สถานะ' })).toBeInTheDocument();
});

test('g3 raw mode says from when raw values exist when the first one is much later than the chosen start', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  const first = Date.now() + 5 * 24 * 3600 * 1000; // far after the chosen start, whatever the range
  fetch.mockImplementation(async (url) => {
    if (url.startsWith('/api/readings/history')) {
      return res({ bucket: '1m', values: 'raw', series: [{ sensorId: 1, points: [{ ts: first, avg: 24, min: 24, max: 24 }, { ts: first + 60000, avg: 24, min: 24, max: 24 }] }] });
    }
    if (url === '/api/rooms') return res({ rooms: [{ id: 1, name: 'ห้อง 1' }] });
    if (url === '/api/sensors') return res({ sensors: [{ id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active' }] });
    return res({ temp_min: 18, temp_max: 26 });
  });
  await user.selectOptions(screen.getByLabelText('ค่าที่แสดง'), 'raw');
  expect(await screen.findByText(/มีค่าดิบตั้งแต่/)).toBeInTheDocument();
});

test('g3 raw mode shows no "มีค่าดิบตั้งแต่" note when raw values start at the beginning of the range', async () => {
  const user = userEvent.setup();
  render(<HistoryPage />);
  await screen.findByText('หน้า 1/3');
  await user.selectOptions(screen.getByLabelText('ค่าที่แสดง'), 'raw');
  await screen.findByText('หน้า 1/3');
  expect(screen.queryByText(/มีค่าดิบตั้งแต่/)).not.toBeInTheDocument();
});
