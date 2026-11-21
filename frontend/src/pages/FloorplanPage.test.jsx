import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import FloorplanPage from './FloorplanPage.jsx';
import { answerDialog, dialog, saveNow } from './floorplanTestUtils.js';

let authUser;
let estimates;
const handlers = {};
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: authUser }) }));
vi.mock('../hooks/useSocket.js', () => ({
  useSocket: (event, fn) => {
    handlers[event] = fn;
  },
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: () => {},
}));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
const ROOM = { id: 1, name: 'ห้อง 1', width_m: 23.88, depth_m: 6.31, height_m: 3.2, plan2d_path: null, model3d_path: null };

beforeEach(() => {
  calls.length = 0;
  authUser = { id: 1, role: 'admin' };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  estimates = {};
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
    if (url === '/api/rooms') return res(200, { rooms: [ROOM] });
    if (url === '/api/settings/public') return res(200, { temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/readings/latest')) {
      return res(200, { sensors: [{ sensorId: 1, name: 'โต๊ะกลาง', roomId: 1, state: 'active', x_m: 6, y_m: 3, temp: 24, online: true, inRange: true }] });
    }
    if (url === '/api/sensors') {
      return res(200, { sensors: [
        { id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active' },
        { id: 9, name: 'ตัวใหม่', room_id: null, state: 'unassigned' },
      ] });
    }
    if (url === '/api/rooms/1/ac-units') return res(200, { acUnits: [{ id: 1, code: 'AC-1', x_m: 2.985, y_m: 3.155, active: 1 }] });
    if (url === '/api/rooms/1/estimates/latest') return res(200, { tsMin: 1, acUnits: [{ acId: 1, est_temp: 24.5, confidence: 0.5, ...estimates }] });
    if (url.startsWith('/api/rooms/1/heatmap')) return res(200, { cols: 0, rows: 0, cell: 0.25, values: [] });
    return res(200, {});
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mockRect(container) {
  const svg = container.querySelector('svg');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 });
  return svg;
}

test('viewer sees the plan but no editor toolbar', async () => {
  authUser = { id: 3, role: 'viewer' };
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  expect(screen.queryByRole('button', { name: 'วางเซนเซอร์' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'วางแอร์' })).not.toBeInTheDocument();
});

test('a centre in the URL that was deleted (archived) falls back to the first live centre', async () => {
  render(<MemoryRouter initialEntries={['/floorplan?roomId=9']}><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  expect(screen.getByRole('combobox', { name: 'เลือกศูนย์' })).toHaveValue('1');
  expect(calls.some((c) => c.url.includes('/api/rooms/1/'))).toBe(true);
});

test('admin places a sensor: after บันทึก, PATCH with x_m = 11.94 and the chosen sensor', async () => {
  const user = userEvent.setup();
  const { container } = render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  await user.click(screen.getByRole('button', { name: 'วางเซนเซอร์' }));
  await user.selectOptions(await screen.findByLabelText('เซนเซอร์ที่จะวาง'), '9');
  const svg = mockRect(container);
  fireEvent.click(svg, { clientX: 477.5, clientY: 126.2 });
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false); // only in the draft so far
  await saveNow(user);
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
    url: '/api/sensors/9',
    body: { roomId: 1, x_m: 11.94, y_m: 3.16, state: 'active' },
  });
});

test('2D: step hint for placing, live x/y while hovering, Esc leaves the tool', async () => {
  const user = userEvent.setup();
  const { container } = render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  await user.click(screen.getByRole('button', { name: 'วางเซนเซอร์' }));
  await user.selectOptions(await screen.findByLabelText('เซนเซอร์ที่จะวาง'), '9');
  expect(screen.getByText('ขั้นที่ 2: คลิกบนผังเพื่อวางเซนเซอร์ที่เลือก')).toBeInTheDocument();
  fireEvent.pointerMove(mockRect(container), { clientX: 477.5, clientY: 126.2 });
  expect(screen.getByTestId('pointer-readout')).toHaveTextContent('x 11.94 ม. · y 3.16 ม.');
  await user.keyboard('{Escape}');
  expect(screen.getByRole('button', { name: 'วางเซนเซอร์' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByLabelText('เซนเซอร์ที่จะวาง')).not.toBeInTheDocument();
});

test('admin places an AC: the form suggests the next code; บันทึก POSTs it', async () => {
  const user = userEvent.setup();
  const { container } = render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  await user.click(screen.getByRole('button', { name: 'วางแอร์' }));
  fireEvent.click(mockRect(container), { clientX: 100, clientY: 50 });
  await user.keyboard('{Enter}');
  await saveNow(user);
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeTruthy());
  const post = calls.find((c) => c.method === 'POST');
  expect(post.url).toBe('/api/rooms/1/ac-units');
  expect(post.body.code).toBe('AC-2');
});

test('switching to 3D without WebGL shows the Thai message and falls back to 2D', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  await user.click(screen.getByRole('button', { name: '3D' }));
  // the lazily imported 3D bundle (three + drei) is slow to load in jsdom
  // wait for the settled state: message shown by the page AND 2D active again
  await waitFor(
    () => {
      expect(screen.getByText('เบราว์เซอร์นี้ไม่รองรับมุมมอง 3D')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '2D' })).toHaveAttribute('aria-pressed', 'true');
    },
    { timeout: 20000 },
  );
  expect(screen.getByTestId('ac-pin')).toBeInTheDocument();
}, 30000);

test('estimates:updated reloads estimates', async () => {
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  const n = calls.filter((c) => c.url === '/api/rooms/1/estimates/latest').length;
  await act(async () => handlers['estimates:updated']({ roomId: 1, tsMin: 2 }));
  await waitFor(() => expect(calls.filter((c) => c.url === '/api/rooms/1/estimates/latest').length).toBeGreaterThan(n));
});

test('AC pins show the live estimate with ~ (no %), and ~ ข้อมูลไม่พอ when the server says it is not enough', async () => {
  authUser = { id: 3, role: 'viewer' };
  const { unmount } = render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getByTestId('ac-pin')).toHaveTextContent('~24.5 °C'));
  expect(screen.getByTestId('ac-pin').textContent).not.toMatch(/%/);
  unmount();
  estimates = { enough: false };
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getByTestId('ac-pin')).toHaveTextContent('~ ข้อมูลไม่พอ'));
});

// ---- t7: AC detail panel (read-only, all roles) -------------------------------------------------------
const AC_STATS = {
  acId: 1, code: 'AC-1', name: 'แอร์ 1', roomId: 1, roomName: 'ห้อง 1', x_m: 2.985, y_m: 3.155,
  estimate: { tsMin: 1, est_temp: 24.5, enough: true }, reason: null,
  nearestSensors: [{ sensorId: 1, name: 'โต๊ะกลาง', distance_m: 3.1, online: true, temp: 24 }],
  incidents: { count7d: 1, count30d: 3, latest: [{ id: 5, type: 'ac_zone_hotter', state: 'open', opened_at: 1 }] },
};
function stubStats(body = AC_STATS) {
  const base = global.fetch;
  vi.stubGlobal('fetch', vi.fn(async (url, init) => (url === '/api/ac-units/1/stats' ? res(200, body) : base(url, init))));
}

test('viewer clicks an AC → read-only detail panel with 7 / 30 day counts (no edit panel)', async () => {
  authUser = { id: 3, role: 'viewer' };
  stubStats();
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await userEvent.click(await screen.findByTestId('ac-pin'));
  expect(await screen.findByRole('complementary', { name: 'รายละเอียดแอร์' })).toBeInTheDocument();
  expect(await screen.findByTestId('ac-count-7d')).toHaveTextContent('1');
  expect(screen.getByTestId('ac-count-30d')).toHaveTextContent('3');
  expect(screen.getByTestId('ac-detail-estimate')).toHaveTextContent('~24.5 °C');
  expect(screen.queryByRole('complementary', { name: 'รายละเอียดที่เลือก' })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'ปิดรายละเอียด' }));
  expect(screen.queryByRole('complementary', { name: 'รายละเอียดแอร์' })).not.toBeInTheDocument();
});

test('viewer clicking a sensor opens nothing (sensor details stay admin-only)', async () => {
  authUser = { id: 3, role: 'viewer' };
  stubStats();
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await userEvent.click(await screen.findByTestId('sensor-pin'));
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
});

test('admin clicking an AC gets the position editor and the stats side by side', async () => {
  stubStats();
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await userEvent.click(await screen.findByTestId('ac-pin'));
  expect(await screen.findByRole('complementary', { name: 'รายละเอียดที่เลือก' })).toBeInTheDocument();
  expect(await screen.findByTestId('ac-count-30d')).toHaveTextContent('3');
});

test('a room without sensors: the plan label is the short ~ ข้อมูลไม่พอ and the reason is shown once (heatmap note)', async () => {
  authUser = { id: 3, role: 'viewer' };
  const base = global.fetch;
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (url.startsWith('/api/readings/latest')) return res(200, { sensors: [] });
    if (url === '/api/rooms/1/estimates/latest') return res(200, { tsMin: null, acUnits: [] });
    return base(url, init);
  }));
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  const pin = await screen.findByTestId('ac-pin');
  await waitFor(() => expect(within(pin).getByTestId('pin-label')).toHaveTextContent(/^~ ข้อมูลไม่พอ$/));
  expect(screen.getByText('ห้องนี้ยังไม่มีเซนเซอร์')).toBeInTheDocument(); // once: the heatmap note
  expect(screen.queryByText('ยังไม่มีข้อมูล heatmap')).not.toBeInTheDocument();
});


// ---- t8: phone layout (cards list under the plan) ------------------------------------------------------
function stubMatchMedia(matching) {
  vi.stubGlobal('matchMedia', (q) => ({
    matches: matching.some((m) => q.includes(m)),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
}

test('narrow screen: the cards list shows sensors and ACs left → right, with value and status', async () => {
  authUser = { id: 3, role: 'viewer' };
  stubMatchMedia(['max-width: 640px']);
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  const list = await screen.findByRole('list', { name: 'รายการเซนเซอร์และแอร์' });
  await waitFor(() => expect(within(list).getAllByTestId('pin-card')).toHaveLength(2));
  const [first, second] = within(list).getAllByTestId('pin-card');
  expect(first).toHaveTextContent('AC-1'); // x 2.985 < sensor at x 6
  await waitFor(() => expect(first).toHaveTextContent('~24.5 °C'));
  expect(second).toHaveTextContent('โต๊ะกลาง');
  expect(second).toHaveTextContent('24.0 °C');
  expect(second).toHaveTextContent('ในเกณฑ์');
  expect(screen.getByRole('button', { name: 'ซูมเข้า' })).toBeInTheDocument();
});

test('narrow screen: tapping an AC card opens the AC detail; a viewer cannot open a sensor card', async () => {
  authUser = { id: 3, role: 'viewer' };
  stubMatchMedia(['max-width: 640px']);
  stubStats();
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  const list = await screen.findByRole('list', { name: 'รายการเซนเซอร์และแอร์' });
  await waitFor(() => expect(within(list).getAllByTestId('pin-card')).toHaveLength(2));
  expect(within(list).queryByRole('button', { name: /โต๊ะกลาง/ })).not.toBeInTheDocument();
  await userEvent.click(within(list).getByRole('button', { name: /AC-1/ }));
  expect(await screen.findByRole('complementary', { name: 'รายละเอียดแอร์' })).toBeInTheDocument();
});

test('wide screen: no cards list and no zoom controls', async () => {
  authUser = { id: 3, role: 'viewer' };
  stubMatchMedia([]);
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  expect(screen.queryByRole('list', { name: 'รายการเซนเซอร์และแอร์' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'ซูมเข้า' })).not.toBeInTheDocument();
});

test('narrow screen: choosing a card scrolls the detail panel into view (it opens above the cards list)', async () => {
  authUser = { id: 3, role: 'viewer' };
  stubMatchMedia(['max-width: 640px']);
  stubStats();
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  try {
    render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
    const list = await screen.findByRole('list', { name: 'รายการเซนเซอร์และแอร์' });
    await waitFor(() => expect(within(list).getAllByTestId('pin-card')).toHaveLength(2));
    expect(scroll).not.toHaveBeenCalled();
    await userEvent.click(within(list).getByRole('button', { name: /AC-1/ }));
    await screen.findByRole('complementary', { name: 'รายละเอียดแอร์' });
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(scroll.mock.contexts[0]).toBe(screen.getByRole('complementary', { name: 'รายละเอียดแอร์' }).parentElement);
  } finally {
    delete Element.prototype.scrollIntoView;
  }
});

test('narrow screen: picking a pin on the plan itself does not scroll the page', async () => {
  authUser = { id: 3, role: 'viewer' };
  stubMatchMedia(['max-width: 640px']);
  stubStats();
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  try {
    render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
    await userEvent.click(await screen.findByTestId('ac-pin'));
    await screen.findByRole('complementary', { name: 'รายละเอียดแอร์' });
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    delete Element.prototype.scrollIntoView;
  }
});
