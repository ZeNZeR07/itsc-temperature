// Floor-plan editing UX in both modes. Plan3D is stubbed (jsdom has no WebGL): the stub records the props the
// page passes so the tests can drive onPlace / onMove / onPointer like the real 3D view does.
import { test, expect, vi, afterEach, beforeEach, describe } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import FloorplanPage from './FloorplanPage.jsx';
import { answerDialog, dialog, saveNow } from './floorplanTestUtils.js';

let authUser;
let plan3d;
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: authUser }) }));
vi.mock('../hooks/useSocket.js', () => ({
  useSocket: () => {},
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: () => {},
}));
vi.mock('../floorplan/Plan3D.jsx', () => ({
  default: (props) => {
    plan3d = props;
    return <div data-testid="plan3d" data-tool={props.tool ?? ''} />;
  },
}));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let patchStatus;
const ROOM = { id: 1, name: 'ห้อง 1', width_m: 23.88, depth_m: 6.31, height_m: 3.2, plan2d_path: null, model3d_path: null };

beforeEach(() => {
  calls.length = 0;
  plan3d = null;
  patchStatus = 200;
  authUser = { id: 1, role: 'admin' };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
    if (method === 'PATCH') return patchStatus < 400 ? res(200, { sensor: {} }) : res(patchStatus, { error: 'out_of_room' });
    if (url === '/api/rooms') return res(200, { rooms: [ROOM] });
    if (url === '/api/settings/public') return res(200, { temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/readings/latest')) {
      return res(200, { sensors: [{ sensorId: 1, name: 'โต๊ะกลาง', roomId: 1, state: 'active', x_m: 6, y_m: 3, temp: 24, online: true, inRange: true }] });
    }
    if (url === '/api/sensors') {
      return res(200, { sensors: [
        { id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3 },
        { id: 9, name: 'ตัวใหม่', room_id: null, state: 'unassigned', x_m: null, y_m: null },
        { id: 5, name: 'ห้องอื่น', room_id: 2, state: 'active', x_m: 1, y_m: 1 },
      ] });
    }
    if (url === '/api/rooms/1/ac-units') return res(200, { acUnits: [{ id: 1, code: 'AC-1', x_m: 2.985, y_m: 3.155, active: 1 }] });
    if (url === '/api/rooms/1/estimates/latest') return res(200, { tsMin: 1, acUnits: [{ acId: 1, est_temp: 24.5, confidence: 0.5 }] });
    if (url.startsWith('/api/rooms/1/heatmap')) return res(200, { cols: 0, rows: 0, cell: 0.25, values: [] });
    return res(200, {});
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open3d(user) {
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  await user.click(screen.getByRole('button', { name: '3D' }));
  await screen.findByTestId('plan3d');
}

describe.each(['viewer', 'staff'])('%s', (role) => {
  test('sees no editing tools in 2D or 3D, and the 3D view is read-only', async () => {
    authUser = { id: 3, role };
    const user = userEvent.setup();
    render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
    await screen.findByTestId('ac-pin');
    expect(screen.queryByRole('toolbar', { name: 'เครื่องมือแก้ไขผัง' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '3D' }));
    await screen.findByTestId('plan3d');
    expect(screen.queryByRole('toolbar', { name: 'เครื่องมือแก้ไขผัง' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'วางเซนเซอร์' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'เลื่อน' })).not.toBeInTheDocument();
    expect(plan3d.tool).toBeNull();
  });
});

test('admin gets วางแอร์, วางเซนเซอร์ and เลื่อน in 3D', async () => {
  const user = userEvent.setup();
  await open3d(user);
  const bar = screen.getByRole('toolbar', { name: 'เครื่องมือแก้ไขผัง' });
  expect(bar).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'วางแอร์' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'วางเซนเซอร์' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'เลื่อน' })).toBeInTheDocument();
});

test('admin places a sensor in 3D: step hints, draft message, PATCH like 2D on บันทึก', async () => {
  const user = userEvent.setup();
  await open3d(user);
  await user.click(screen.getByRole('button', { name: 'วางเซนเซอร์' }));
  expect(screen.getByText(/ขั้นที่ 1: เลือกเซนเซอร์/)).toBeInTheDocument();
  const select = screen.getByLabelText('เซนเซอร์ที่จะวาง');
  // only sensors of this room or unassigned ones
  expect([...select.options].map((o) => o.value)).toEqual(['', '1', '9']);
  await user.selectOptions(select, '9');
  expect(screen.getByText('ขั้นที่ 2: คลิกบนพื้นห้องเพื่อวางเซนเซอร์ที่เลือก')).toBeInTheDocument();
  expect(plan3d.tool).toBe('place-sensor');

  await act(async () => plan3d.onPointer({ x_m: 11.94, y_m: 1.61 }));
  expect(screen.getByTestId('pointer-readout')).toHaveTextContent('x 11.94 ม. · y 1.61 ม.');

  await act(async () => plan3d.onPlace({ x_m: 11.94, y_m: 1.61 }));
  expect(screen.getByRole('status')).toHaveTextContent('วาง ตัวใหม่ ที่ x 11.94 ม., y 1.61 ม. แล้ว (ยังไม่บันทึก)');
  // ready for the next sensor
  expect(screen.getByText(/ขั้นที่ 1: เลือกเซนเซอร์/)).toBeInTheDocument();
  // hint, pointer readout and the result message live in ONE fixed-height status bar (no second reserved line → the plan starts higher)
  const bar = screen.getByTestId('status-bar');
  expect(bar).toContainElement(screen.getByRole('status'));
  expect(bar).toContainElement(screen.getByTestId('pointer-readout'));
  expect(bar.className).toMatch(/\bh-28\b/); // fits 3-4 lines on a phone
  expect(bar.className).toMatch(/sm:h-11/); // one line on a desktop
  expect(bar.className).toMatch(/justify-start/);
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  await saveNow(user);
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
    url: '/api/sensors/9',
    body: { roomId: 1, x_m: 11.94, y_m: 1.61, state: 'active' },
  });
  expect(await screen.findByRole('status')).toHaveTextContent('บันทึกการเปลี่ยนแปลงแล้ว: วางเซนเซอร์ 1');
});

test('placing without choosing a sensor explains what to do and does not save', async () => {
  const user = userEvent.setup();
  await open3d(user);
  await user.click(screen.getByRole('button', { name: 'วางเซนเซอร์' }));
  await act(async () => plan3d.onPlace({ x_m: 1, y_m: 1 }));
  expect(screen.getByRole('alert')).toHaveTextContent('เลือกเซนเซอร์ที่จะวางก่อน');
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
});

test('admin moves a sensor in 3D: PATCH {x_m, y_m} on บันทึก and success message', async () => {
  const user = userEvent.setup();
  await open3d(user);
  await user.click(screen.getByRole('button', { name: 'เลื่อน' }));
  expect(plan3d.tool).toBe('move');
  expect(screen.getByText(/ลากแอร์หรือเซนเซอร์ไปยังตำแหน่งใหม่/)).toBeInTheDocument();
  await act(async () => plan3d.onMove({ kind: 'sensor', id: 1, x_m: 9.5, y_m: 2.25 }));
  await saveNow(user);
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/api/sensors/1', body: { x_m: 9.5, y_m: 2.25 } });
  expect(await screen.findByRole('status')).toHaveTextContent('บันทึกการเปลี่ยนแปลงแล้ว: ย้ายเซนเซอร์ 1');
});

test('a failed save shows the Thai error', async () => {
  patchStatus = 400;
  const user = userEvent.setup();
  await open3d(user);
  await user.click(screen.getByRole('button', { name: 'เลื่อน' }));
  await act(async () => plan3d.onMove({ kind: 'sensor', id: 1, x_m: 9.5, y_m: 2.25 }));
  await saveNow(user);
  expect(await screen.findByRole('alert')).toHaveTextContent('พิกัดอยู่นอกขอบเขตห้อง');
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

test('Esc leaves the current tool', async () => {
  const user = userEvent.setup();
  await open3d(user);
  await user.click(screen.getByRole('button', { name: 'วางเซนเซอร์' }));
  expect(screen.getByText('กด Esc หรือปุ่ม ยกเลิก เพื่อออกจากเครื่องมือ')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.getByRole('button', { name: 'วางเซนเซอร์' })).toHaveAttribute('aria-pressed', 'false');
  expect(plan3d.tool).toBeNull();
  expect(screen.queryByText(/ขั้นที่ 1/)).not.toBeInTheDocument();
});

test('the ยกเลิก button leaves the current tool', async () => {
  const user = userEvent.setup();
  await open3d(user);
  expect(screen.queryByRole('button', { name: 'ยกเลิก' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'เลื่อน' }));
  await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
  expect(screen.getByRole('button', { name: 'เลื่อน' })).toHaveAttribute('aria-pressed', 'false');
  expect(plan3d.tool).toBeNull();
});

test('the chosen tool is kept when switching between 2D and 3D (both views have the same tools)', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  await user.click(screen.getByRole('button', { name: 'วางแอร์' }));
  await user.click(screen.getByRole('button', { name: '3D' }));
  await screen.findByTestId('plan3d');
  expect(plan3d.tool).toBe('place-ac');
  await user.click(screen.getByRole('button', { name: 'เลื่อน' }));
  await user.click(screen.getByRole('button', { name: '2D' }));
  expect(screen.getByRole('button', { name: 'เลื่อน' })).toHaveAttribute('aria-pressed', 'true');
});

test('a colour legend is shown in both modes', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  const legend = screen.getByRole('list', { name: 'คำอธิบายสี' });
  for (const t of ['ในเกณฑ์', 'นอกเกณฑ์', 'ออฟไลน์', 'แอร์']) expect(legend).toHaveTextContent(t);
  expect(legend).toHaveTextContent('18.0 °C');
  expect(legend).toHaveTextContent('26.0 °C');
  await user.click(screen.getByRole('button', { name: '3D' }));
  await screen.findByTestId('plan3d');
  expect(screen.getByRole('list', { name: 'คำอธิบายสี' })).toBeInTheDocument();
});

test('phone: the editing tools stay folded behind "แก้ไขผัง" so the plan is the first thing seen; a chosen tool keeps it open', async () => {
  vi.stubGlobal('matchMedia', (q) => ({ matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  const user = userEvent.setup();
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  expect(screen.queryByRole('toolbar', { name: 'เครื่องมือแก้ไขผัง' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'แก้ไขผัง' }));
  expect(screen.getByRole('toolbar', { name: 'เครื่องมือแก้ไขผัง' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'วางเซนเซอร์' }));
  expect(screen.getByRole('button', { name: 'วางเซนเซอร์' })).toHaveAttribute('aria-pressed', 'true');
});

test('desktop: the editing toolbar is open from the start (no "แก้ไขผัง" fold button)', async () => {
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  expect(screen.getByRole('toolbar', { name: 'เครื่องมือแก้ไขผัง' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'แก้ไขผัง' })).not.toBeInTheDocument();
});
