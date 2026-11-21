import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import AcDetailPanel from './AcDetailPanel.jsx';

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const ac = { id: 7, code: 'AC-2', name: 'แอร์ฝั่งหน้า', x_m: 9, y_m: 3.15 };
const STATS = {
  acId: 7, code: 'AC-2', name: 'แอร์ฝั่งหน้า', roomId: 1, roomName: 'ห้อง 1', x_m: 9, y_m: 3.15,
  estimate: { tsMin: 1, est_temp: 24.24, enough: true }, reason: null,
  nearestSensors: [
    { sensorId: 1, name: 'โต๊ะกลาง', distance_m: 2.5, online: true, temp: 24.3 },
    { sensorId: 2, name: 'ประตู', distance_m: 4.1, online: false, temp: null },
  ],
  incidents: {
    count7d: 2, count30d: 5,
    latest: [{ id: 41, type: 'ac_zone_hotter', state: 'open', opened_at: Date.UTC(2026, 10, 3, 3, 0, 0) }],
  },
};
let body;
const show = (props = {}) => render(<MemoryRouter><AcDetailPanel ac={ac} onClose={() => {}} {...props} /></MemoryRouter>);

beforeEach(() => {
  body = STATS;
  vi.stubGlobal('fetch', vi.fn(async (url) => (url === '/api/ac-units/7/stats' ? res(200, body) : res(404, { error: 'not_found' }))));
});
afterEach(() => vi.unstubAllGlobals());

test('shows code + name, position, nearest sensors, ~ estimate (no %) and incident counts', async () => {
  show();
  expect(await screen.findByTestId('ac-detail-estimate')).toHaveTextContent('~24.2 °C');
  expect(screen.getByTestId('ac-detail-estimate').textContent).not.toMatch(/%/);
  expect(screen.getByRole('heading', { name: /AC-2/ })).toHaveTextContent('แอร์ฝั่งหน้า');
  expect(screen.getByText(/x 9\.00 ม\., y 3\.15 ม\./)).toBeInTheDocument();
  expect(screen.getByText(/โต๊ะกลาง/)).toHaveTextContent('2.5 ม.');
  expect(screen.getByText(/โต๊ะกลาง/)).toHaveTextContent('24.3 °C');
  expect(screen.getByText(/ประตู/)).toHaveTextContent('ออฟไลน์');
  expect(screen.getByTestId('ac-count-7d')).toHaveTextContent('2');
  expect(screen.getByTestId('ac-count-30d')).toHaveTextContent('5');
});

test('g5-sim-mac: a simulated nearby sensor is labelled (จำลอง), a real one is not', async () => {
  body = { ...STATS, nearestSensors: [{ ...STATS.nearestSensors[0], simulated: true }, STATS.nearestSensors[1]] };
  show();
  expect(await screen.findByText(/โต๊ะกลาง/)).toHaveTextContent('โต๊ะกลาง (จำลอง) · ห่าง');
  expect(screen.getByText(/ประตู/).textContent).not.toContain('จำลอง');
});

test('latest incidents link to the incident page', async () => {
  show();
  const link = await screen.findByRole('link', { name: /#41/ });
  expect(link).toHaveAttribute('href', '/incidents/41');
});

test('no estimate: shows ~ ข้อมูลไม่พอ with the reason', async () => {
  body = { ...STATS, estimate: null, reason: 'no_sensors', nearestSensors: [] };
  show();
  expect(await screen.findByTestId('ac-detail-estimate')).toHaveTextContent('~ ข้อมูลไม่พอ');
  expect(screen.getByText('ห้องนี้ยังไม่มีเซนเซอร์')).toBeInTheDocument();
});

test('offline sensors reason is spelled out', async () => {
  body = { ...STATS, estimate: null, reason: 'no_online_sensors' };
  show();
  expect(await screen.findByText('ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์')).toBeInTheDocument();
});

test('an AC without incidents says so', async () => {
  body = { ...STATS, incidents: { count7d: 0, count30d: 0, latest: [] } };
  show();
  expect(await screen.findByText('ยังไม่เคยมีเหตุการณ์')).toBeInTheDocument();
  expect(screen.getByTestId('ac-count-7d')).toHaveTextContent('0');
});

test('is read-only (no inputs) and ปิด calls onClose', async () => {
  const onClose = vi.fn();
  show({ onClose });
  await screen.findByTestId('ac-detail-estimate');
  expect(screen.queryAllByRole('textbox')).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'ปิดรายละเอียด' }));
  expect(onClose).toHaveBeenCalled();
});

test('a failed load shows an error, not stale or zero numbers', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => res(500, { error: 'boom' })));
  show();
  await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
  expect(screen.queryByTestId('ac-count-7d')).not.toBeInTheDocument();
});

test('shows ชนิด: ฝังเพดาน by default and ชนิด: ติดผนัง with the mounting height for a wall AC', async () => {
  const { unmount } = show();
  expect(await screen.findByTestId('ac-detail-kind')).toHaveTextContent('ชนิด: ฝังเพดาน');
  unmount();
  show({ ac: { ...ac, kind: 'wall', facing_deg: 0, mount_height_m: 2.2 } });
  expect(await screen.findByTestId('ac-detail-kind')).toHaveTextContent('ชนิด: ติดผนัง · สูงจากพื้น 2.20 ม.');
});

test('the kind comes from the stats when the clicked AC object has none', async () => {
  body = { ...STATS, kind: 'wall', facing_deg: 90, mount_height_m: 2.5 };
  show();
  expect(await screen.findByTestId('ac-detail-kind')).toHaveTextContent('ชนิด: ติดผนัง · สูงจากพื้น 2.50 ม.');
});
