import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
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

test('viewer does not get any export control in the DOM', async () => {
  authUser = { role: 'viewer' };
  const { container } = render(<HistoryPage />);
  await screen.findByRole('table');
  expect(container.textContent).not.toContain('ส่งออก');
});
