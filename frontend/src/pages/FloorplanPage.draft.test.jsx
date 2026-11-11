// Draft editing: nothing is written until บันทึก; undo/redo; save summary and partial failure; leave warnings;
// AC placement form; side panel. Plan3D is stubbed (no WebGL in jsdom) and records its props.
import { test, expect, vi, afterEach, beforeEach, describe } from 'vitest';
import { render, screen, waitFor, act, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { MemoryRouter } from 'react-router-dom';
import FloorplanPage from './FloorplanPage.jsx';
import { answerDialog, dialog, saveNow } from './floorplanTestUtils.js';

let authUser;
let plan3d;
const handlers = {};
let polling = null;
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: authUser }) }));
vi.mock('../hooks/useSocket.js', () => ({
  useSocket: (event, fn) => {
    handlers[event] = fn;
  },
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: (fn) => {
    polling = fn;
  },
}));
vi.mock('../floorplan/Plan3D.jsx', () => ({
  default: (props) => {
    plan3d = props;
    return <div data-testid="plan3d" data-tool={props.tool ?? ''} />;
  },
}));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let failUrl;
let rooms;
const ROOM = { id: 1, name: 'ห้อง 1', width_m: 23.88, depth_m: 6.31, height_m: 3.2, plan2d_path: 'plan.png', model3d_path: null };
const ROOM2 = { id: 2, name: 'ห้องใหม่', width_m: 10, depth_m: 8, height_m: 3, plan2d_path: null, model3d_path: null };
const RECT = { left: 0, top: 0, width: 955, height: 252.4, right: 955, bottom: 252.4 };
const writes = () => calls.filter((c) => c.method !== 'GET');

beforeEach(() => {
  calls.length = 0;
  plan3d = null;
  polling = null;
  failUrl = null;
  rooms = [ROOM, ROOM2];
  authUser = { id: 1, role: 'admin' };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
    if (method !== 'GET') {
      if (url === failUrl) return res(400, { error: 'out_of_room' });
      if (method === 'DELETE') return { ok: true, status: 204, json: async () => null };
      return res(method === 'POST' ? 201 : 200, {});
    }
    if (url === '/api/rooms') return res(200, { rooms });
    if (url === '/api/settings/public') return res(200, { temp_min: 18, temp_max: 26 });
    if (url === '/api/readings/latest?roomId=1&includeDisabled=1') {
      return res(200, { sensors: [{ sensorId: 1, name: 'โต๊ะกลาง', roomId: 1, state: 'active', x_m: 6, y_m: 3, temp: 24, online: true, inRange: true }] });
    }
    if (url.startsWith('/api/readings/latest')) return res(200, { sensors: [] });
    if (url === '/api/sensors') {
      return res(200, { sensors: [
        { id: 1, name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3 },
        { id: 9, name: 'ตัวใหม่', room_id: null, state: 'unassigned', x_m: null, y_m: null },
      ] });
    }
    if (url === '/api/rooms/1/ac-units') return res(200, { acUnits: [{ id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 2.985, y_m: 3.155, active: 1 }] });
    if (url.endsWith('/ac-units')) return res(200, { acUnits: [] });
    if (url.includes('/estimates/latest')) return res(200, { tsMin: 1, acUnits: [] });
    if (url.includes('/heatmap')) return res(200, { cols: 0, rows: 0, cell: 0.25, values: [] });
    return res(200, {});
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open2d() {
  const view = render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByTestId('ac-pin');
  await screen.findByTestId('sensor-pin');
  return view;
}
const svgOf = (container) => {
  const svg = container.querySelector('svg[role="img"]');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(RECT);
  return svg;
};
const saveBtn = () => screen.getAllByRole('button', { name: 'บันทึก' })[0];
const sensorCx = () => screen.getAllByTestId('sensor-pin')[0].querySelector('circle').getAttribute('cx');

async function moveSensorIn3d(user, x_m = 9.5, y_m = 2.25) {
  await user.click(screen.getByRole('button', { name: '3D' }));
  await screen.findByTestId('plan3d');
  await user.click(screen.getByRole('button', { name: 'เลื่อน' }));
  await act(async () => plan3d.onMove({ kind: 'sensor', id: 1, x_m, y_m }));
}

async function placeAcIn2d(user, container, at = { clientX: 400, clientY: 100 }) {
  await user.click(screen.getByRole('button', { name: 'วางแอร์' }));
  fireEvent.click(svgOf(container), at);
  return screen.findByRole('form', { name: 'เพิ่มแอร์ใหม่' });
}

describe('draft basics', () => {
  test('บันทึก is disabled until something changes; a change shows the counter and is not sent', async () => {
    const user = userEvent.setup();
    await open2d();
    expect(saveBtn()).toBeDisabled();
    expect(screen.getByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeInTheDocument();
    await moveSensorIn3d(user);
    expect(saveBtn()).toBeEnabled();
    expect(screen.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  test('the same draft is shown in 2D and 3D; draft pins are marked', async () => {
    const user = userEvent.setup();
    await open2d();
    await moveSensorIn3d(user);
    expect(plan3d.sensors.find((s) => s.sensorId === 1)).toMatchObject({ x_m: 9.5, y_m: 2.25, draft: true });
    await user.click(screen.getByRole('button', { name: '2D' }));
    expect(sensorCx()).toBe('9.5');
    expect(screen.getAllByTestId('sensor-pin')[0]).toHaveAttribute('data-draft', 'true');
  });

  test('ย้อนกลับ restores a moved pin; ทำซ้ำ moves it again; Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y work too', async () => {
    const user = userEvent.setup();
    await open2d();
    await moveSensorIn3d(user);
    await user.click(screen.getByRole('button', { name: '2D' }));
    expect(sensorCx()).toBe('9.5');
    await user.click(screen.getByRole('button', { name: 'ย้อนกลับ' }));
    expect(sensorCx()).toBe('6');
    expect(saveBtn()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'ทำซ้ำ' }));
    expect(sensorCx()).toBe('9.5');
    await user.keyboard('{Control>}z{/Control}');
    expect(sensorCx()).toBe('6');
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(sensorCx()).toBe('9.5');
    await user.keyboard('{Control>}z{/Control}');
    await user.keyboard('{Control>}y{/Control}');
    expect(sensorCx()).toBe('9.5');
  });

  test('ยกเลิกการแก้ไขทั้งหมด asks first, then throws the draft away', async () => {
    const user = userEvent.setup();
    await open2d();
    await moveSensorIn3d(user);
    await user.click(screen.getByRole('button', { name: 'ยกเลิกการแก้ไขทั้งหมด' }));
    expect(dialog()).toHaveTextContent('ยกเลิกการแก้ไขทั้งหมด 1 รายการ');
    expect(window.confirm).not.toHaveBeenCalled(); // the shared dialog, never the browser's
    await answerDialog(user, 'กลับไปแก้ต่อ');
    expect(saveBtn()).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'ยกเลิกการแก้ไขทั้งหมด' }));
    expect(within(dialog()).getByRole('listitem')).toHaveTextContent('ย้ายเซนเซอร์');
    await answerDialog(user, 'ยกเลิกการแก้ไข');
    expect(saveBtn()).toBeDisabled();
    expect(plan3d.sensors[0]).toMatchObject({ x_m: 6, y_m: 3 });
  });

  test('live data (socket reading and polling reload) does not overwrite a draft position', async () => {
    const user = userEvent.setup();
    await open2d();
    await moveSensorIn3d(user);
    await act(async () => handlers['reading:new']({ sensorId: 1, temp: 25.5 }));
    await act(async () => polling());
    await waitFor(() => expect(plan3d.sensors[0].temp).toBe(24)); // reloaded from the server
    expect(plan3d.sensors[0]).toMatchObject({ x_m: 9.5, y_m: 2.25 });
  });
});

describe('saving', () => {
  test('บันทึก confirms with a summary, sends the changes in order, shows a toast and reloads', async () => {
    const user = userEvent.setup();
    const { container } = await open2d();
    const form = await placeAcIn2d(user, container);
    await user.click(within(form).getByRole('button', { name: 'เพิ่มแอร์' }));
    await moveSensorIn3d(user);
    expect(screen.getByText('มีการเปลี่ยนแปลง 2 รายการที่ยังไม่บันทึก')).toBeInTheDocument();
    const before = calls.length;
    await user.click(saveBtn());
    // the shared ConfirmDialog lists each change; the browser's confirm is never used
    expect(dialog()).toHaveTextContent('บันทึกการเปลี่ยนแปลงลงระบบ?');
    expect(within(dialog()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['เพิ่มแอร์ AC-2', 'ย้ายเซนเซอร์ โต๊ะกลาง']);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(writes()).toEqual([]); // nothing is sent while the dialog is open
    await answerDialog(user, 'บันทึก');
    expect(await screen.findByRole('status')).toHaveTextContent('บันทึกการเปลี่ยนแปลงแล้ว: เพิ่มแอร์ 1, ย้ายเซนเซอร์ 1');
    expect(writes().map((c) => [c.method, c.url])).toEqual([
      ['POST', '/api/rooms/1/ac-units'],
      ['PATCH', '/api/sensors/1'],
    ]);
    expect(writes()[0].body).toMatchObject({ code: 'AC-2', name: 'แอร์ 2' });
    expect(writes()[1].body).toEqual({ x_m: 9.5, y_m: 2.25 });
    // reloaded from the server afterwards
    expect(calls.slice(before).some((c) => c.method === 'GET' && c.url === '/api/rooms/1/ac-units')).toBe(true);
    expect(saveBtn()).toBeDisabled();
  });

  test('cancelling the save confirm sends nothing', async () => {
    const user = userEvent.setup();
    await open2d();
    await moveSensorIn3d(user);
    await user.click(saveBtn());
    await answerDialog(user, 'ยกเลิก');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(writes()).toEqual([]);
    expect(saveBtn()).toBeEnabled();
  });

  test('a failure stops the save, names the failed item and keeps it (and the rest) in the draft', async () => {
    const user = userEvent.setup();
    const { container } = await open2d();
    const form = await placeAcIn2d(user, container);
    await user.click(within(form).getByRole('button', { name: 'เพิ่มแอร์' }));
    await moveSensorIn3d(user);
    failUrl = '/api/sensors/1';
    await saveNow(user);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('บันทึกไม่สำเร็จที่รายการ “ย้ายเซนเซอร์ โต๊ะกลาง”: พิกัดอยู่นอกขอบเขตห้อง');
    expect(alert).toHaveTextContent('บันทึกแล้ว 1 รายการ, ยังไม่บันทึก 1 รายการ');
    expect(screen.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeInTheDocument();
    expect(plan3d.sensors[0]).toMatchObject({ x_m: 9.5, draft: true });
    // fixing the server and saving again sends only the remaining change
    failUrl = null;
    calls.length = 0;
    await saveNow(user);
    await screen.findByRole('status');
    expect(writes().map((c) => [c.method, c.url])).toEqual([['PATCH', '/api/sensors/1']]);
  });
});

describe('placing an AC', () => {
  test('2D: click -> inline form with the next free code and name; Enter adds a dashed draft AC', async () => {
    const user = userEvent.setup();
    const { container } = await open2d();
    const form = await placeAcIn2d(user, container);
    expect(within(form).getByLabelText('รหัสแอร์')).toHaveValue('AC-2');
    expect(within(form).getByLabelText('ชื่อแอร์')).toHaveValue('แอร์ 2');
    expect(screen.getByTestId('pending-marker')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('ชื่อแอร์'));
    await user.type(within(form).getByLabelText('ชื่อแอร์'), 'แอร์ประตู{Enter}');
    expect(screen.queryByRole('form', { name: 'เพิ่มแอร์ใหม่' })).not.toBeInTheDocument();
    const pins = screen.getAllByTestId('ac-pin');
    expect(pins).toHaveLength(2);
    expect(pins[1]).toHaveAttribute('data-draft', 'true');
    expect(pins[1]).toHaveTextContent('AC-2');
    expect(writes()).toEqual([]);
    // the tool stays on, the next one gets AC-3
    expect(screen.getByRole('button', { name: 'วางแอร์' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(svgOf(container), { clientX: 700, clientY: 100 });
    const form2 = await screen.findByRole('form', { name: 'เพิ่มแอร์ใหม่' });
    expect(within(form2).getByLabelText('รหัสแอร์')).toHaveValue('AC-3');
  });

  test('Esc closes the form without adding (the tool stays on); a duplicate code is refused', async () => {
    const user = userEvent.setup();
    const { container } = await open2d();
    let form = await placeAcIn2d(user, container);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'เพิ่มแอร์ใหม่' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'วางแอร์' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByTestId('ac-pin')).toHaveLength(1);
    fireEvent.click(svgOf(container), { clientX: 400, clientY: 100 });
    form = await screen.findByRole('form', { name: 'เพิ่มแอร์ใหม่' });
    await user.clear(within(form).getByLabelText('รหัสแอร์'));
    await user.type(within(form).getByLabelText('รหัสแอร์'), 'ac-1{Enter}');
    expect(within(form).getByRole('alert')).toHaveTextContent('รหัส ac-1 มีอยู่แล้วในห้องนี้');
    expect(screen.getAllByTestId('ac-pin')).toHaveLength(1);
  });

  test('3D: วางแอร์ is available; clicking the floor opens the same form and the AC appears in the 3D view', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(screen.getByRole('button', { name: '3D' }));
    await screen.findByTestId('plan3d');
    await user.click(screen.getByRole('button', { name: 'วางแอร์' }));
    expect(plan3d.tool).toBe('place-ac');
    await act(async () => plan3d.onPlace({ x_m: 12, y_m: 4 }));
    const form = screen.getByRole('form', { name: 'เพิ่มแอร์ใหม่' });
    expect(plan3d.marker).toEqual({ x_m: 12, y_m: 4 });
    await user.click(within(form).getByRole('button', { name: 'เพิ่มแอร์' }));
    expect(plan3d.acUnits.find((a) => a.code === 'AC-2')).toMatchObject({ x_m: 12, y_m: 4, draft: true });
    expect(plan3d.marker).toBeNull();
  });
});

describe('side panel', () => {
  test('clicking an AC opens its details; typing x moves it; ปิดใช้งาน removes it and saves as DELETE', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(screen.getAllByTestId('ac-pin')[0]);
    const panel = screen.getByRole('complementary', { name: 'รายละเอียดที่เลือก' });
    expect(panel).toHaveTextContent('แอร์ AC-1');
    expect(within(panel).getByLabelText('ชื่อแอร์')).toHaveValue('แอร์ 1');
    const x = within(panel).getByLabelText('x (ม.)');
    expect(x).toHaveValue(2.985);
    await user.clear(x);
    await user.type(x, '4.5{Enter}');
    expect(screen.getAllByTestId('ac-pin')[0].querySelector('rect').getAttribute('x')).toBe(String(4.5 - 0.42));
    // out of the room is refused
    const x2 = within(screen.getByRole('complementary', { name: 'รายละเอียดที่เลือก' })).getByLabelText('x (ม.)');
    await user.clear(x2);
    await user.type(x2, '99{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('x ต้องเป็นตัวเลขระหว่าง 0 ถึง 23.88 ม.');
    await user.click(screen.getByRole('button', { name: 'ปิดใช้งาน' }));
    expect(screen.queryByTestId('ac-pin')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'รายละเอียดที่เลือก' })).not.toBeInTheDocument();
    await user.click(saveBtn());
    expect(dialog()).toHaveTextContent('ปิดใช้งานแอร์ AC-1');
    await answerDialog(user, 'บันทึก');
    await screen.findByRole('status');
    expect(writes().map((c) => [c.method, c.url])).toEqual([['DELETE', '/api/ac-units/1']]);
  });

  test('the sensor panel points to จัดการ > เซนเซอร์ for renaming (the new sensor page)', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(screen.getAllByTestId('sensor-pin')[0]);
    const panel = screen.getByRole('complementary', { name: 'รายละเอียดที่เลือก' });
    expect(panel).toHaveTextContent('ชื่อเซนเซอร์แก้ได้ที่ จัดการ > เซนเซอร์');
    expect(panel).not.toHaveTextContent('อุปกรณ์');
  });

  test('a sensor can be taken off the plan (PATCH x/y null on save)', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(screen.getAllByTestId('sensor-pin')[0]);
    const panel = screen.getByRole('complementary', { name: 'รายละเอียดที่เลือก' });
    expect(panel).toHaveTextContent('เซนเซอร์ โต๊ะกลาง');
    await user.click(within(panel).getByRole('button', { name: 'ย้ายออกจากผัง' }));
    expect(screen.queryByTestId('sensor-pin')).not.toBeInTheDocument();
    await saveNow(user);
    await screen.findByRole('status');
    expect(writes()).toEqual([{ method: 'PATCH', url: '/api/sensors/1', body: { x_m: null, y_m: null } }]);
  });

  test('3D: a pin picked in the 3D view opens the same panel', async () => {
    const user = userEvent.setup();
    await open2d();
    await user.click(screen.getByRole('button', { name: '3D' }));
    await screen.findByTestId('plan3d');
    expect(plan3d.selectable).toBe(true);
    await act(async () => plan3d.onSelect({ kind: 'sensor', id: 1 }));
    expect(screen.getByRole('complementary', { name: 'รายละเอียดที่เลือก' })).toHaveTextContent('เซนเซอร์ โต๊ะกลาง');
    expect(plan3d.selected).toEqual({ kind: 'sensor', id: 1 });
  });

  test('viewers cannot select pins', async () => {
    authUser = { id: 3, role: 'viewer' };
    const user = userEvent.setup();
    await open2d();
    await user.click(screen.getAllByTestId('ac-pin')[0]);
    expect(screen.queryByRole('complementary', { name: 'รายละเอียดที่เลือก' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'บันทึก' })).not.toBeInTheDocument();
  });
});

describe('leaving with unsaved changes', () => {
  test('beforeunload is blocked only while there are unsaved changes', async () => {
    const user = userEvent.setup();
    await open2d();
    const ev1 = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev1);
    expect(ev1.defaultPrevented).toBe(false);
    await moveSensorIn3d(user);
    const ev2 = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev2);
    expect(ev2.defaultPrevented).toBe(true);
  });

  test('switching room asks first; cancelling keeps the room and the draft', async () => {
    const user = userEvent.setup();
    await open2d();
    await moveSensorIn3d(user);
    window.confirm.mockReturnValueOnce(false);
    await user.selectOptions(screen.getByLabelText('เลือกศูนย์'), '2');
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('ยังไม่บันทึก'));
    expect(screen.getByLabelText('เลือกศูนย์')).toHaveValue('1');
    expect(saveBtn()).toBeEnabled();
    await user.selectOptions(screen.getByLabelText('เลือกศูนย์'), '2');
    expect(screen.getByLabelText('เลือกศูนย์')).toHaveValue('2');
    expect(saveBtn()).toBeDisabled();
  });

  test('an in-app link click asks first and is cancelled when the user says no', async () => {
    const user = userEvent.setup();
    render(
      <>
        <a href="/history">ประวัติ</a>
        <FloorplanPage />
      </>,
    );
    await screen.findByTestId('sensor-pin');
    await moveSensorIn3d(user);
    window.confirm.mockReturnValueOnce(false);
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    screen.getByText('ประวัติ').dispatchEvent(ev);
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('ยังไม่บันทึก'));
    expect(ev.defaultPrevented).toBe(true);
  });

  // The browser Back button goes through popstate, not a link click: it must ask too.
  async function openViaRouter(user) {
    window.history.replaceState(null, '', '/history');
    render(
      <BrowserRouter>
        <Link to="/floorplan">ไปผังห้อง</Link>
        <Routes>
          <Route path="/history" element={<p>หน้าประวัติ</p>} />
          <Route path="/floorplan" element={<FloorplanPage />} />
        </Routes>
      </BrowserRouter>,
    );
    await user.click(screen.getByText('ไปผังห้อง'));
    await screen.findByTestId('sensor-pin');
    await moveSensorIn3d(user);
  }

  test('browser Back asks first; saying no stays on the plan with the draft kept', async () => {
    const user = userEvent.setup();
    await openViaRouter(user);
    window.confirm.mockClear();
    window.confirm.mockReturnValueOnce(false);
    await act(async () => {
      window.history.back();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('ยังไม่บันทึก'));
    await waitFor(() => expect(window.location.pathname).toBe('/floorplan'));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByText('หน้าประวัติ')).not.toBeInTheDocument();
    expect(saveBtn()).toBeEnabled();
    expect(window.confirm).toHaveBeenCalledTimes(1);
  });

  test('browser Back with a yes leaves the plan', async () => {
    const user = userEvent.setup();
    await openViaRouter(user);
    window.confirm.mockClear();
    window.confirm.mockReturnValueOnce(true);
    await act(async () => {
      window.history.back();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('หน้าประวัติ')).toBeInTheDocument();
  });
});

describe('coming from ตั้งค่าศูนย์ (วางบนผังตอนนี้)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  test('?placeSensor= opens วางเซนเซอร์ with that sensor picked, so one click places it', async () => {
    window.history.replaceState(null, '', '/floorplan?roomId=1&placeSensor=9');
    const { container } = await open2d();
    expect(screen.getByRole('button', { name: 'วางเซนเซอร์' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByLabelText('เซนเซอร์ที่จะวาง')).toHaveValue('9'));
    expect(screen.getByText(/ขั้นที่ 2/)).toBeInTheDocument();
    fireEvent.click(svgOf(container), { clientX: 400, clientY: 100 });
    expect(await screen.findByText(/วาง ตัวใหม่ ที่ x/)).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  test('viewers get no tool from ?placeSensor=', async () => {
    authUser = { id: 2, role: 'viewer' };
    window.history.replaceState(null, '', '/floorplan?roomId=1&placeSensor=9');
    await open2d();
    expect(screen.queryByRole('button', { name: 'วางเซนเซอร์' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('เซนเซอร์ที่จะวาง')).not.toBeInTheDocument();
  });
});

describe('new room without a plan image', () => {
  test('2D shows an empty-state hint, the 1 m grid and rulers', async () => {
    rooms = [ROOM2];
    render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent('ห้องนี้ยังไม่มีรูปผัง');
    expect(note).toHaveTextContent('อัปโหลดรูปผัง (PNG/JPG)');
    expect(note).toHaveTextContent('วางแอร์');
    expect(screen.getByTestId('grid-1m')).toBeInTheDocument();
    expect(screen.getByTestId('ruler-x')).toBeInTheDocument();
    expect(screen.getByTestId('ruler-y')).toBeInTheDocument();
  });

  test('a room with a plan image shows the grid only while editing', async () => {
    const user = userEvent.setup();
    await open2d();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.queryByTestId('grid-1m')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'เลื่อน' }));
    expect(screen.getByTestId('grid-1m')).toBeInTheDocument();
  });
});
