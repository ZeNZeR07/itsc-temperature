import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import SensorsPage from './SensorsPage.jsx';
import SensorDetailPage from './SensorDetailPage.jsx';
import SystemPage from './SystemPage.jsx';
import GatewaysPage from './GatewaysPage.jsx';
import { DELETE_HELP, DISABLE_HELP, ENABLE_HELP, ENABLE_LOOSE_HELP, IGNORE_HELP } from './SensorLifecycle.jsx';

const socketHandlers = vi.hoisted(() => ({}));
vi.mock('../../hooks/useSocket.js', () => ({
  useSocket: (event, fn) => { socketHandlers[event] = fn; },
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: () => {},
}));

let role;
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'ทดสอบ', role } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let sensors;
let status;
const ACTIVE = { id: 2, mac: 'a4c138ea7953', name: 'โต๊ะกลาง', room_id: 1, state: 'active', x_m: 6, y_m: 3, offset_c: 0, registered: 1 };
const OFF = { id: 3, mac: 'a4c138000003', name: 'มุมห้อง', room_id: 1, state: 'disabled', x_m: 18, y_m: 3, offset_c: 0, registered: 1 };
const LOOSE_OFF = { id: 4, mac: 'a4c138000004', name: 'ตัวสำรอง', room_id: null, state: 'disabled', x_m: null, y_m: null, offset_c: 0, registered: 1 };
const HEARD = { id: 5, mac: 'a4c138aaaaaa', name: 'MI_A4C138AAAAAA', room_id: null, state: 'unassigned', offset_c: 0, registered: 0 };

beforeEach(() => {
  role = 'admin';
  calls.length = 0;
  sensors = [ACTIVE, OFF, LOOSE_OFF, HEARD];
  status = {
    mqtt: { connected: true, lastMessageAt: Date.now(), received: 1, rejected: 0, invalid: 0 },
    gateways: [{ id: 1, topic: 'sim_gw', name: 'sim_gw', online: 1, last_seen: Date.now() }, { id: 2, topic: 'gw_floor2', name: 'ชั้น 2', online: 0, last_seen: 1000 }],
    db: { sizeBytes: 1024, rawRows: 1, m1Rows: 1 },
    storage: { pendingWrites: 0 },
    notifier: { pending: 0, tokenConfigured: true, chatConfigured: true },
    backup: { lastFile: 'b', lastAt: Date.now() },
    snapshots: { count: 1 },
    uptimeS: 100,
    version: '0.1.0',
  };
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const key = `${method} ${url}`;
    if (key === 'GET /api/sensors') return res(200, { sensors });
    if (key === 'GET /api/rooms') return res(200, { rooms: [{ id: 1, name: 'Co-Working' }] });
    if (key === 'GET /api/readings/latest') return res(200, { sensors: [] });
    if (key === 'GET /api/system/status') return res(200, status);
    if (method === 'PATCH' && url.startsWith('/api/sensors/')) return res(200, { sensor: { ...ACTIVE, ...body } });
    if (method === 'DELETE' && url.startsWith('/api/sensors/')) return res(200, { mode: 'soft', closedIncidents: 0 });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const writes = () => calls.filter((c) => c.method !== 'GET');
function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}
const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/admin/sensors" element={<SensorsPage />} />
      <Route path="/admin/sensors/:id" element={<SensorDetailPage />} />
      <Route path="/admin/system" element={<SystemPage />} />
      <Route path="/admin/gateways" element={<GatewaysPage />} />
    </Routes>
    <Where />
  </MemoryRouter>,
);

const openMenu = async (user, name) => user.click(await screen.findByRole('button', { name: `เมนูเพิ่มเติม ${name}` }));

test('sensor list: the same row actions as the centre page (place button + ⋯ menu), no explanation text, no delete', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  const row = (await screen.findByText('โต๊ะกลาง')).closest('tr');
  expect(within(row).getByRole('link', { name: 'ย้ายบนผัง โต๊ะกลาง' })).toHaveAttribute('href', '/floorplan?roomId=1&placeSensor=2');
  expect(within(row).getAllByRole('button')).toHaveLength(1); // only ⋯
  expect(within(row).queryByText(DISABLE_HELP)).not.toBeInTheDocument();
  expect(screen.queryByText(DELETE_HELP)).not.toBeInTheDocument();
  expect(screen.queryByText(ENABLE_HELP)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /ลบเซนเซอร์/ })).not.toBeInTheDocument();
  await openMenu(user, 'โต๊ะกลาง');
  const menu = screen.getByRole('menu', { name: 'เมนูเพิ่มเติม โต๊ะกลาง' });
  expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['สอบเทียบ', 'ข้อมูลดิบ', 'ปิดใช้ชั่วคราว']);
  expect(within(menu).queryByRole('menuitem', { name: /ลบ/ })).not.toBeInTheDocument();
  // the name is the link to the detail page; there is no separate "รายละเอียด" link in the row
  expect(within(row).getByRole('link', { name: 'โต๊ะกลาง' })).toHaveAttribute('href', '/admin/sensors/2');
  expect(within(row).queryByRole('link', { name: /^รายละเอียด/ })).not.toBeInTheDocument();
  // a disabled sensor offers "เปิดใช้" in the same menu
  await user.keyboard('{Escape}');
  await openMenu(user, 'มุมห้อง');
  expect(within(screen.getByRole('menu', { name: 'เมนูเพิ่มเติม มุมห้อง' })).getByRole('menuitem', { name: 'เปิดใช้' })).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: 'ปิดใช้ชั่วคราว' })).not.toBeInTheDocument();
  // a sensor in no centre has no plan to be placed on
  const loose = screen.getByText('ตัวสำรอง').closest('tr');
  expect(within(loose).queryByRole('link', { name: /บนผัง/ })).not.toBeInTheDocument();
});

test('disable temporarily: the dialog carries the explanation (stays on the plan, grey), then PATCHes state disabled', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  await openMenu(user, 'โต๊ะกลาง');
  await user.click(screen.getByRole('menuitem', { name: 'ปิดใช้ชั่วคราว' }));
  const dlg = screen.getByRole('dialog');
  expect(dlg).toHaveTextContent(DISABLE_HELP);
  expect(dlg).toHaveTextContent('สีเทา');
  expect(dlg).toHaveTextContent('ตำแหน่งเดิม');
  await user.click(within(dlg).getByRole('button', { name: 'ยกเลิก' }));
  expect(writes()).toEqual([]);
  await openMenu(user, 'โต๊ะกลาง');
  await user.click(screen.getByRole('menuitem', { name: 'ปิดใช้ชั่วคราว' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดใช้ชั่วคราว' }));
  await waitFor(() => expect(writes()[0]).toMatchObject({ url: '/api/sensors/2', method: 'PATCH', body: { state: 'disabled' } }));
});

test('enable: restores active when the sensor has a centre, unassigned when it has none (no confirm)', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  await openMenu(user, 'มุมห้อง');
  await user.click(screen.getByRole('menuitem', { name: 'เปิดใช้' }));
  await waitFor(() => expect(writes()[0]).toMatchObject({ url: '/api/sensors/3', body: { state: 'active' } }));
  await openMenu(user, 'ตัวสำรอง');
  await user.click(screen.getByRole('menuitem', { name: 'เปิดใช้' }));
  await waitFor(() => expect(writes()[1]).toMatchObject({ url: '/api/sensors/4', body: { state: 'unassigned' } }));
});

test('detail page: the place button says ย้ายบนผัง once the sensor is placed, วางบนผัง before (same as the lists)', async () => {
  const { unmount } = renderAt('/admin/sensors/2');
  expect(await screen.findByRole('link', { name: 'ย้ายบนผัง' })).toHaveAttribute('href', '/floorplan?roomId=1&placeSensor=2');
  unmount();
  sensors = [{ ...ACTIVE, x_m: null, y_m: null }];
  renderAt('/admin/sensors/2');
  expect(await screen.findByRole('link', { name: 'วางบนผัง' })).toBeInTheDocument();
});

test('detail page shows the offset label in Thai', async () => {
  renderAt('/admin/sensors/2');
  expect(await screen.findByText('ค่าชดเชย (offset)')).toBeInTheDocument();
});

test.each(['admin', 'staff'])('g4b-fix detail (%s): no battery/signal rows without values; offset reads "ยังไม่สอบเทียบ" until calibrated, then the figure', async (r) => {
  role = r;
  const { unmount } = renderAt('/admin/sensors/2');
  await screen.findByText('ค่าชดเชย (offset)');
  expect(screen.queryByText('แบตเตอรี่')).not.toBeInTheDocument();
  expect(screen.queryByText('สัญญาณ')).not.toBeInTheDocument();
  expect(screen.getByText('ยังไม่สอบเทียบ')).toBeInTheDocument();
  expect(screen.queryByText('0.00 °C')).not.toBeInTheDocument();
  unmount();
  sensors = [{ ...ACTIVE, offset_c: -0.3, calibrated_at: Date.now() }];
  renderAt('/admin/sensors/2');
  expect(await screen.findByText('-0.30 °C')).toBeInTheDocument();
  expect(screen.queryByText('ยังไม่สอบเทียบ')).not.toBeInTheDocument();
});

test('delete: only on the detail page, in the danger zone; the confirm button stays disabled until the exact name is typed', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors/2');
  const zone = await screen.findByRole('region', { name: 'ลบเซนเซอร์' });
  expect(within(zone).getByText(DELETE_HELP)).toBeInTheDocument();
  await user.click(within(zone).getByRole('button', { name: 'ลบเซนเซอร์ โต๊ะกลาง' }));
  const dlg = screen.getByRole('dialog');
  const ok = within(dlg).getByRole('button', { name: 'ยืนยันลบเซนเซอร์' });
  expect(ok).toBeDisabled();
  await user.type(within(dlg).getByRole('textbox'), 'โต๊ะ');
  expect(ok).toBeDisabled();
  await user.type(within(dlg).getByRole('textbox'), 'กลาง');
  expect(ok).toBeEnabled();
  await user.click(ok);
  await waitFor(() => expect(writes()[0]).toMatchObject({ url: '/api/sensors/2', method: 'DELETE' }));
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/admin/sensors'));
});

test('g4 P17: the delete dialog lists the 2 main effects; the rest is behind a "รายละเอียด" toggle', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors/2');
  const zone = await screen.findByRole('region', { name: 'ลบเซนเซอร์' });
  await user.click(within(zone).getByRole('button', { name: 'ลบเซนเซอร์ โต๊ะกลาง' }));
  const dlg = screen.getByRole('dialog');
  const more = within(dlg).getByText('รายละเอียด').closest('details');
  const main = within(dlg).getAllByRole('listitem').filter((li) => !more.contains(li));
  expect(main).toHaveLength(2);
  expect(main[0]).toHaveTextContent('หายไปจากศูนย์ ผังห้อง และทุกรายการ');
  expect(main[0]).toHaveTextContent('เหตุการณ์ที่ยังเปิดอยู่จะถูกปิดอัตโนมัติ');
  expect(main[1]).toHaveTextContent('ประวัติและเหตุการณ์เก่ายังเก็บไว้ในรายงาน');
  expect(more).not.toHaveAttribute('open');
  await user.click(within(dlg).getByText('รายละเอียด'));
  expect(more).toHaveAttribute('open');
  expect(more).toHaveTextContent('ถ้า gateway ยังได้ยินเซนเซอร์นี้');
  expect(more).toHaveTextContent('ล้างประวัติเดิม');
});

test('a discovered MAC (heard by the gateway): MAC links to the detail page, can be added or switched off (neighbour wording), but has no delete button', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors');
  const box = await screen.findByRole('region', { name: 'พบเซนเซอร์ใหม่' });
  expect(within(box).getByRole('link', { name: 'รายละเอียด a4:c1:38:aa:aa:aa' })).toHaveAttribute('href', '/admin/sensors/5');
  expect(within(box).queryByRole('button', { name: /ลบเซนเซอร์/ })).not.toBeInTheDocument();
  expect(within(box).getByRole('button', { name: 'เพิ่มเข้าระบบ a4:c1:38:aa:aa:aa' })).toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'ปิดใช้ชั่วคราว a4:c1:38:aa:aa:aa' }));
  expect(screen.getByRole('dialog')).toHaveTextContent(IGNORE_HELP);
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิดใช้ชั่วคราว' }));
  await waitFor(() => expect(writes()[0]).toMatchObject({ url: '/api/sensors/5', method: 'PATCH', body: { state: 'disabled' } }));
});

test('sensor detail page: switch section + a separate danger zone; deleting returns to the list', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors/2');
  const sw = await screen.findByRole('region', { name: 'เปิด/ปิดใช้เซนเซอร์' });
  expect(within(sw).getByText(DISABLE_HELP)).toBeInTheDocument();
  expect(within(sw).queryByRole('button', { name: /ลบเซนเซอร์/ })).not.toBeInTheDocument();
  const zone = screen.getByRole('region', { name: 'ลบเซนเซอร์' });
  expect(within(zone).getByRole('heading', { name: 'ลบเซนเซอร์' })).toBeInTheDocument();
  expect(screen.queryByText('โซนอันตราย')).not.toBeInTheDocument(); // the heading is the action, not a generic label
  await user.click(within(zone).getByRole('button', { name: 'ลบเซนเซอร์ โต๊ะกลาง' }));
  await user.type(within(screen.getByRole('dialog')).getByRole('textbox'), 'โต๊ะกลาง{Enter}');
  // Enter in the confirmation must not submit the rename form
  expect(writes()).toEqual([]);
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ยืนยันลบเซนเซอร์' }));
  await waitFor(() => expect(writes()[0]).toMatchObject({ url: '/api/sensors/2', method: 'DELETE' }));
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/admin/sensors'));
});

test('detail page of a sensor in no centre does not promise "stays on the plan"', async () => {
  const user = userEvent.setup();
  renderAt('/admin/sensors/5'); // heard by the gateway, in no centre
  let sw = await screen.findByRole('region', { name: 'เปิด/ปิดใช้เซนเซอร์' });
  expect(within(sw).getByText(IGNORE_HELP)).toBeInTheDocument();
  expect(within(sw).queryByText(DISABLE_HELP)).not.toBeInTheDocument();
  // and the button / dialog call it by its MAC, as the list does
  await user.click(within(sw).getByRole('button', { name: 'ปิดใช้ชั่วคราว a4:c1:38:aa:aa:aa' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('ปิดใช้ชั่วคราว “a4:c1:38:aa:aa:aa”?');
});

test('detail page of a heard sensor is titled by its MAC with the gateway label in grey, as the lists show it', async () => {
  sensors = [...sensors, { id: 6, mac: 'a4c138000007', name: 'MI_C', room_id: null, state: 'unassigned', offset_c: 0, registered: 0 }];
  renderAt('/admin/sensors/6');
  expect(await screen.findByRole('heading', { level: 1, name: 'a4:c1:38:00:00:07' })).toBeInTheDocument();
  expect(screen.getByText(/ป้ายจาก gateway MI_C · ยังไม่ระบุศูนย์/)).toBeInTheDocument();
});

test('detail page of a disabled sensor in no centre explains where it goes when switched on', async () => {
  renderAt('/admin/sensors/4');
  const sw = await screen.findByRole('region', { name: 'เปิด/ปิดใช้เซนเซอร์' });
  expect(within(sw).getByText(ENABLE_LOOSE_HELP)).toBeInTheDocument();
  expect(within(sw).queryByText(ENABLE_HELP)).not.toBeInTheDocument();
});

test('sensor detail page of a disabled sensor explains and offers เปิดใช้', async () => {
  renderAt('/admin/sensors/3');
  const sw = await screen.findByRole('region', { name: 'เปิด/ปิดใช้เซนเซอร์' });
  expect(within(sw).getByText(ENABLE_HELP)).toBeInTheDocument();
  expect(within(sw).getByRole('button', { name: 'เปิดใช้ มุมห้อง' })).toBeInTheDocument();
});

test('staff / viewer see no disable, enable or delete buttons on the list or the detail page', async () => {
  for (const r of ['staff', 'viewer']) {
    role = r;
    const first = renderAt('/admin/sensors');
    await screen.findByText('โต๊ะกลาง');
    expect(screen.queryByRole('button', { name: /ปิดใช้ชั่วคราว|เปิดใช้|ลบเซนเซอร์/ })).not.toBeInTheDocument();
    first.unmount();
    const second = renderAt('/admin/sensors/2');
    await screen.findByRole('heading', { name: 'โต๊ะกลาง' });
    expect(screen.queryByRole('button', { name: /ปิดใช้ชั่วคราว|เปิดใช้|ลบเซนเซอร์/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'ลบเซนเซอร์' })).not.toBeInTheDocument();
    second.unmount();
  }
  expect(writes()).toEqual([]);
});

test('gateways page: admin deletes a gateway only after typing its name; there is no restore', async () => {
  const user = userEvent.setup();
  renderAt('/admin/gateways');
  const card = await screen.findByTestId('gateways-page');
  expect(within(card).queryByRole('button', { name: /ตั้งชื่อ/ })).toBeNull(); // renaming is on the gateway's own page
  // delete: the dialog says it cannot be undone and asks for the name
  await user.click(within(card).getByRole('button', { name: 'เมนูเพิ่มเติม gw_floor2' }));
  await user.click(screen.getByRole('menuitem', { name: 'ลบ gateway' }));
  const dlg = screen.getByRole('dialog');
  expect(dlg).toHaveTextContent('เรียกคืนไม่ได้');
  expect(dlg).toHaveTextContent('ปิดอัตโนมัติ');
  const confirmBtn = within(dlg).getByRole('button', { name: 'ยืนยันลบ gateway' });
  expect(confirmBtn).toBeDisabled();
  await user.type(within(dlg).getByLabelText('พิมพ์ชื่อ gateway เพื่อยืนยัน'), 'ชั้น');
  expect(confirmBtn).toBeDisabled();
  await user.click(within(dlg).getByRole('button', { name: 'ยกเลิก' }));
  expect(writes()).toHaveLength(0);
  await user.click(within(card).getByRole('button', { name: 'เมนูเพิ่มเติม gw_floor2' }));
  await user.click(screen.getByRole('menuitem', { name: 'ลบ gateway' }));
  const dlg2 = screen.getByRole('dialog');
  await user.type(within(dlg2).getByLabelText('พิมพ์ชื่อ gateway เพื่อยืนยัน'), 'ชั้น 2');
  await user.click(within(dlg2).getByRole('button', { name: 'ยืนยันลบ gateway' }));
  await waitFor(() => expect(writes()[0]).toMatchObject({ url: '/api/gateways/2', method: 'DELETE' }));
  // nothing about "retired / bring back" exists any more
  expect(screen.queryByTestId('retired-gateways')).not.toBeInTheDocument();
  expect(screen.queryByText(/เลิกใช้|กลับมาใช้/)).not.toBeInTheDocument();
});

test('gateways page: staff see the table but no buttons', async () => {
  role = 'staff';
  renderAt('/admin/gateways');
  const card = await screen.findByTestId('gateways-page');
  expect(within(card).getByText('ออนไลน์ 1/2')).toBeInTheDocument();
  expect(within(card).queryByRole('button', { name: /รหัสผ่าน|ตั้งชื่อ|เมนูเพิ่มเติม|เพิ่มแบบตั้งค่าเอง/ })).not.toBeInTheDocument();
});

test('system page: reloads the status when a gateway goes online / offline (gateway:status)', async () => {
  renderAt('/admin/system');
  await screen.findByText('Gateway', { selector: 'h2' });
  const loads = () => calls.filter((c) => c.url === '/api/system/status').length;
  const before = loads();
  expect(socketHandlers['gateway:status']).toBeTypeOf('function');
  act(() => socketHandlers['gateway:status']({ gatewayId: 2, online: false }));
  await waitFor(() => expect(loads()).toBe(before + 1));
});
