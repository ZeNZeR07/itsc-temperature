// AC kind (ฝังเพดาน / ติดผนัง) in the floor-plan editor: a draft like any other edit — nothing is written before บันทึก.
// Plan3D is stubbed (no WebGL in jsdom) and records its props.
import { test, expect, vi, afterEach, beforeEach, describe } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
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
    return <div data-testid="plan3d" />;
  },
}));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
const ROOM = { id: 1, name: 'ห้อง 1', width_m: 23.88, depth_m: 6.31, height_m: 3.2, plan2d_path: 'plan.png', model3d_path: null };
const RECT = { left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 };
const AC1 = { id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 2.985, y_m: 3.155, active: 1, kind: 'cassette', facing_deg: null, mount_height_m: null };
const WALL = { id: 2, code: 'AC-W', name: 'แอร์ผนัง', x_m: 0, y_m: 3, active: 1, kind: 'wall', facing_deg: 0, mount_height_m: 2.4 };
let acs;
const writes = () => calls.filter((c) => c.method !== 'GET');

beforeEach(() => {
  calls.length = 0;
  plan3d = null;
  acs = [AC1, WALL];
  authUser = { id: 1, role: 'admin' };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
    if (method !== 'GET') return res(method === 'POST' ? 201 : 200, {});
    if (url === '/api/rooms') return res(200, { rooms: [ROOM] });
    if (url === '/api/settings/public') return res(200, { temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/readings/latest')) return res(200, { sensors: [] });
    if (url === '/api/sensors') return res(200, { sensors: [] });
    if (url === '/api/rooms/1/ac-units') return res(200, { acUnits: acs });
    if (url.includes('/estimates/latest')) return res(200, { tsMin: 1, acUnits: [] });
    if (url.includes('/heatmap')) return res(200, { cols: 0, rows: 0, cell: 0.25, values: [] });
    if (url.endsWith('/stats')) {
      return res(200, { acId: Number(url.split('/')[3]), code: 'AC-1', name: 'แอร์ 1', roomId: 1, roomName: 'ห้อง 1', x_m: 2.985, y_m: 3.155, estimate: null, reason: null, nearestSensors: [], incidents: { count7d: 0, count30d: 0, latest: [] } });
    }
    return res(200, {});
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open2d() {
  const view = render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findAllByTestId('ac-pin');
  return view;
}
const svgOf = (container) => {
  const svg = container.querySelector('svg[role="img"]');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(RECT);
  return svg;
};
const pinOf = (code) => screen.getAllByTestId('ac-pin').find((p) => p.textContent.includes(code));
const panel = () => screen.getByRole('complementary', { name: 'รายละเอียดที่เลือก' });

describe('existing ACs show their kind icon', () => {
  test('cassette = square, wall = bar + arrow', async () => {
    await open2d();
    expect(pinOf('AC-1').querySelector('[data-testid="ac-icon-cassette"]')).not.toBeNull();
    expect(pinOf('AC-W').querySelector('[data-testid="ac-icon-wall"]')).not.toBeNull();
    expect(pinOf('AC-W').querySelector('[data-testid="ac-wall-arrow"]')).not.toBeNull();
  });
});

describe('editing the kind of an existing AC', () => {
  test('choosing ติดผนัง snaps the AC to the nearest wall as a draft; nothing is sent until บันทึก', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(pinOf('AC-1'));
    expect(within(panel()).getByLabelText('ชนิด')).toHaveValue('cassette');
    expect(within(panel()).queryByLabelText('ความสูงจากพื้น (ม.)')).not.toBeInTheDocument();
    await user.selectOptions(within(panel()).getByLabelText('ชนิด'), 'wall');
    const pin = pinOf('AC-1');
    expect(pin.querySelector('[data-testid="ac-icon-wall"]')).not.toBeNull();
    expect(pin).toHaveAttribute('data-draft', 'true');
    expect(within(panel()).getByLabelText('ความสูงจากพื้น (ม.)')).toHaveValue(2.2);
    expect(writes()).toEqual([]);
    await saveNow(user);
    // 2.985, 3.155 in a 23.88 x 6.31 room: the nearest wall is the top one (distance 3.155 vs left 2.985 -> left)
    expect(writes()).toEqual([
      expect.objectContaining({ method: 'PATCH', url: '/api/ac-units/1', body: { kind: 'wall', x_m: 0, y_m: 3.16, facing_deg: 0, mount_height_m: 2.2 } }),
    ]);
  });

  test('switching a wall AC back to ฝังเพดาน clears the height; ย้อนกลับ restores the wall AC', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(pinOf('AC-W'));
    expect(within(panel()).getByLabelText('ความสูงจากพื้น (ม.)')).toHaveValue(2.4);
    await user.selectOptions(within(panel()).getByLabelText('ชนิด'), 'cassette');
    expect(pinOf('AC-W').querySelector('[data-testid="ac-icon-cassette"]')).not.toBeNull();
    expect(within(panel()).queryByLabelText('ความสูงจากพื้น (ม.)')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'ย้อนกลับ' }));
    expect(pinOf('AC-W').querySelector('[data-testid="ac-icon-wall"]')).not.toBeNull();
    expect(screen.getByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  test('the height of a wall AC is validated (0.3 m .. room height) and saved as a PATCH', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(pinOf('AC-W'));
    const h = within(panel()).getByLabelText('ความสูงจากพื้น (ม.)');
    await user.clear(h);
    await user.type(h, '5{Enter}');
    expect(within(panel()).getByRole('alert')).toHaveTextContent('ระหว่าง 0.3 ถึง 3.2');
    expect(writes()).toEqual([]);
    await user.clear(h);
    await user.type(h, '2.6{Enter}');
    await saveNow(user);
    expect(writes().map((c) => [c.method, c.url, c.body])).toEqual([['PATCH', '/api/ac-units/2', { mount_height_m: 2.6 }]]);
  });

  test('typing x / y for a wall AC keeps it on a wall', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(pinOf('AC-W'));
    const y = within(panel()).getByLabelText('y (ม.)');
    await user.clear(y);
    await user.type(y, '4.5{Enter}');
    await saveNow(user);
    expect(writes()[0].body).toEqual({ y_m: 4.5 });
  });
});

describe('placing a new AC', () => {
  async function openForm(user, container) {
    await user.click(screen.getByRole('button', { name: 'วางแอร์' }));
    fireEvent.click(svgOf(container), { clientX: 12, clientY: 100 }); // 0.15 m from the left wall
    return screen.findByRole('form', { name: 'เพิ่มแอร์ใหม่' });
  }

  test('default is ฝังเพดาน; the height field appears only for ติดผนัง', async () => {
    const user = userEvent.setup();
    const { container } = await open2d();
    const form = await openForm(user, container);
    expect(within(form).getByLabelText('ชนิด')).toHaveValue('cassette');
    expect(within(form).queryByLabelText('ความสูงจากพื้น (ม.)')).not.toBeInTheDocument();
    await user.selectOptions(within(form).getByLabelText('ชนิด'), 'wall');
    expect(within(form).getByLabelText('ความสูงจากพื้น (ม.)')).toHaveValue(2.2);
  });

  test('a wall AC is placed on the nearest wall as a draft and POSTed with kind, facing and height only on บันทึก', async () => {
    const user = userEvent.setup();
    const { container } = await open2d();
    const form = await openForm(user, container);
    await user.selectOptions(within(form).getByLabelText('ชนิด'), 'wall');
    const h = within(form).getByLabelText('ความสูงจากพื้น (ม.)');
    await user.clear(h);
    await user.type(h, '2.5');
    await user.click(within(form).getByRole('button', { name: 'เพิ่มแอร์' }));
    const pins = screen.getAllByTestId('ac-pin');
    expect(pins).toHaveLength(3);
    expect(pins[2].querySelector('[data-testid="ac-icon-wall"]')).not.toBeNull();
    expect(pins[2]).toHaveAttribute('data-draft', 'true');
    expect(writes()).toEqual([]);
    await saveNow(user);
    expect(writes()).toEqual([
      expect.objectContaining({ method: 'POST', url: '/api/rooms/1/ac-units', body: { code: 'AC-2', name: 'แอร์ 2', x_m: 0, y_m: 2.5, kind: 'wall', facing_deg: 0, mount_height_m: 2.5 } }),
    ]);
  });

  test('a wall height outside the room is refused in the form', async () => {
    const user = userEvent.setup();
    const { container } = await open2d();
    const form = await openForm(user, container);
    await user.selectOptions(within(form).getByLabelText('ชนิด'), 'wall');
    const h = within(form).getByLabelText('ความสูงจากพื้น (ม.)');
    await user.clear(h);
    await user.type(h, '9{Enter}');
    expect(within(form).getByRole('alert')).toHaveTextContent('ระหว่าง 0.3 ถึง 3.2');
    expect(screen.getAllByTestId('ac-pin')).toHaveLength(2);
  });
});

describe('dragging', () => {
  test('a wall AC dropped in the middle snaps to the nearest wall; a cassette is not snapped', async () => {
    const user = userEvent.setup();
    const { container } = await open2d();
    await user.click(screen.getByRole('button', { name: 'เลื่อน' }));
    const svg = svgOf(container);
    fireEvent.pointerDown(pinOf('AC-W'), { clientX: 2, clientY: 120 });
    fireEvent.pointerMove(svg, { clientX: 477.5, clientY: 10 });
    fireEvent.pointerUp(svg);
    expect(writes()).toEqual([]);
    await saveNow(user);
    expect(writes().map((c) => [c.url, c.body])).toEqual([['/api/ac-units/2', { x_m: 11.94, y_m: 0, facing_deg: 90 }]]);
  });

  test('3D move of a wall AC is snapped too', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(screen.getByRole('button', { name: '3D' }));
    await screen.findByTestId('plan3d');
    await user.click(screen.getByRole('button', { name: 'เลื่อน' }));
    const { act } = await import('@testing-library/react');
    await act(async () => plan3d.onMove({ kind: 'ac', id: 2, x_m: 22, y_m: 3 }));
    expect(plan3d.acUnits.find((a) => a.id === 2)).toMatchObject({ x_m: 23.88, y_m: 3, facing_deg: 180, kind: 'wall', draft: true });
  });
});

describe('read-only roles', () => {
  test('staff see the icon and the kind in the detail panel but no kind select', async () => {
    authUser = { id: 2, role: 'staff' };
    const user = userEvent.setup();
    await open2d();
    expect(pinOf('AC-W').querySelector('[data-testid="ac-icon-wall"]')).not.toBeNull();
    await user.click(pinOf('AC-W'));
    expect(screen.queryByLabelText('ชนิด')).not.toBeInTheDocument();
    expect(await screen.findByText('ชนิด: ติดผนัง · สูงจากพื้น 2.40 ม.')).toBeInTheDocument();
  });
});
