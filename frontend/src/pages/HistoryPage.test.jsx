import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HistoryPage from './HistoryPage.jsx';

let authUser;
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: authUser }) }));
vi.mock('recharts', () => {
  const Box = ({ children }) => <div>{children}</div>;
  return { ResponsiveContainer: Box, LineChart: Box, Line: Box, XAxis: Box, YAxis: Box, Tooltip: Box, CartesianGrid: Box, ReferenceLine: Box, Legend: Box };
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
  fireEvent.change(screen.getByLabelText('วันที่เริ่ม'), { target: { value: '2099-01-02' } });
  fireEvent.change(screen.getByLabelText('วันที่สิ้นสุด'), { target: { value: '2099-01-01' } });
  expect(await screen.findByText('วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด')).toBeInTheDocument();
  expect(screen.getByLabelText('วันที่เริ่ม')).toHaveAttribute('aria-invalid', 'true');
  expect(calls.filter((u) => u.startsWith('/api/readings/history')).length).toBe(before);
});

test('the selected range is repeated in Thai (Buddhist year)', async () => {
  render(<HistoryPage />);
  fireEvent.change(screen.getByLabelText('วันที่เริ่ม'), { target: { value: '2026-11-01' } });
  fireEvent.change(screen.getByLabelText('วันที่สิ้นสุด'), { target: { value: '2026-11-03' } });
  expect(await screen.findByText('ช่วงที่เลือก: 1/11/2569 – 3/11/2569 (3 วัน)')).toBeInTheDocument();
});

test('PDF over 92 days is disabled with the reason instead of disappearing', async () => {
  render(<HistoryPage />);
  fireEvent.change(screen.getByLabelText('วันที่เริ่ม'), { target: { value: '2026-01-01' } });
  fireEvent.change(screen.getByLabelText('วันที่สิ้นสุด'), { target: { value: '2026-06-01' } });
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
