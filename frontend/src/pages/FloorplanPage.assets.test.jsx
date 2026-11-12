// Admin file handling on the floor-plan page: delete the 2D plan, upload errors in Thai, 3D model upload
// (.glb as is, .html converted in the browser first) and the draft alignment controls.
import { test, expect, vi, afterEach, beforeEach, describe } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import FloorplanPage from './FloorplanPage.jsx';
import { answerDialog, dialog, saveNow } from './floorplanTestUtils.js';

let authUser;
let plan3d;
let room;
let postResult; // { status, body } for the next upload POST, else success
const converter = vi.hoisted(() => ({ convertHtmlToGlb: vi.fn(), glbBounds: vi.fn() }));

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
vi.mock('../floorplan/htmlToGlb.js', async (orig) => ({ ...(await orig()), ...converter }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
const BASE = { id: 1, name: 'ห้อง 1', width_m: 23.88, depth_m: 6.31, height_m: 3.2, plan2d_path: null, model3d_path: null };

beforeEach(() => {
  calls.length = 0;
  plan3d = null;
  postResult = null;
  room = { ...BASE };
  authUser = { id: 1, role: 'admin' };
  converter.convertHtmlToGlb.mockReset();
  converter.glbBounds.mockReset();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body });
    if (url === '/api/rooms') return res(200, { rooms: [room] });
    if (method === 'POST' && /\/api\/rooms\/1\/(plan2d|model3d)$/.test(url)) {
      if (postResult) return res(postResult.status, postResult.body);
      const kind = url.endsWith('plan2d') ? 'plan2d' : 'model3d';
      room = { ...room, [`${kind}_path`]: `new.${kind === 'plan2d' ? 'png' : 'glb'}` };
      return res(200, { room });
    }
    if (method === 'DELETE' && /\/api\/rooms\/1\/(plan2d|model3d)$/.test(url)) {
      room = { ...room, [`${url.endsWith('plan2d') ? 'plan2d' : 'model3d'}_path`]: null };
      return { ok: true, status: 204, json: async () => { throw new Error('no body'); } };
    }
    if (method === 'PATCH' && url === '/api/rooms/1') {
      const b = JSON.parse(init.body);
      room = { ...room, ...b };
      return res(200, { room });
    }
    if (method === 'GET' && url.startsWith('/api/rooms/1/model3d')) return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) };
    if (url === '/api/settings/public') return res(200, { temp_min: 18, temp_max: 26 });
    if (url.startsWith('/api/readings/latest')) return res(200, { sensors: [] });
    if (url === '/api/sensors') return res(200, { sensors: [] });
    if (url === '/api/rooms/1/ac-units') return res(200, { acUnits: [] });
    if (url === '/api/rooms/1/estimates/latest') return res(200, { tsMin: 1, acUnits: [] });
    if (url.startsWith('/api/rooms/1/heatmap')) return res(200, { cols: 0, rows: 0, cell: 0.25, values: [] });
    return res(200, {});
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const posts = () => calls.filter((c) => c.method === 'POST');
async function open(user, mode = '2d') {
  render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
  await screen.findByRole('group', { name: 'โหมดมุมมอง' });
  await screen.findByLabelText('เลือกศูนย์');
  if (mode === '3d') {
    await user.click(screen.getByRole('button', { name: '3D' }));
    await screen.findByTestId('plan3d');
  }
}
const pick = (label, file) => fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'plan.png', { type: 'image/png' });

describe.each(['viewer', 'staff'])('%s', (role) => {
  test('has no upload / delete / alignment controls', async () => {
    authUser = { id: 3, role };
    room = { ...BASE, plan2d_path: 'p.png', model3d_path: 'm.glb' };
    const user = userEvent.setup();
    await open(user);
    expect(screen.queryByLabelText('อัปโหลดรูปผัง')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ลบรูปผัง' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '3D' }));
    await screen.findByTestId('plan3d');
    expect(screen.queryByLabelText('เลือกโมเดล 3D')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ลบโมเดล 3D' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('ขนาด')).not.toBeInTheDocument();
  });
});

describe('2D plan: delete', () => {
  test('admin sees ลบรูปผัง only when the room has a plan', async () => {
    const user = userEvent.setup();
    await open(user);
    expect(screen.getByLabelText('อัปโหลดรูปผัง')).toHaveAttribute('accept', 'image/png,image/jpeg');
    expect(screen.queryByRole('button', { name: 'ลบรูปผัง' })).not.toBeInTheDocument();
  });

  test('confirm -> DELETE plan2d -> rooms reloaded -> notice', async () => {
    room = { ...BASE, plan2d_path: 'p.png' };
    const user = userEvent.setup();
    await open(user);
    await user.click(screen.getByRole('button', { name: 'ลบรูปผัง' }));
    expect(dialog()).toHaveTextContent('ลบรูปผังนี้?');
    expect(window.confirm).not.toHaveBeenCalled(); // the shared ConfirmDialog, never the browser's
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false); // nothing is deleted while the dialog is open
    await answerDialog(user, 'ลบรูปผัง');
    expect(await screen.findByText('ลบรูปผังแล้ว')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/rooms/1/plan2d')).toBe(true);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'ลบรูปผัง' })).not.toBeInTheDocument());
  });

  test('cancelling the confirm deletes nothing', async () => {
    room = { ...BASE, plan2d_path: 'p.png' };
    const user = userEvent.setup();
    await open(user);
    await user.click(screen.getByRole('button', { name: 'ลบรูปผัง' }));
    await answerDialog(user, 'ยกเลิก');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});

describe('2D plan: upload errors', () => {
  test('a non-image is refused in the browser with the Thai text; nothing is sent', async () => {
    const user = userEvent.setup();
    await open(user);
    pick('อัปโหลดรูปผัง', new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('รองรับเฉพาะไฟล์รูป PNG หรือ JPG');
    expect(posts()).toHaveLength(0);
  });

  test('a file over 10 MB is refused in the browser', async () => {
    const user = userEvent.setup();
    await open(user);
    const big = new File(['x'], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    pick('อัปโหลดรูปผัง', big);
    expect(await screen.findByRole('alert')).toHaveTextContent('ไฟล์ใหญ่เกิน 10 MB');
    expect(posts()).toHaveLength(0);
  });

  test.each([
    [400, 'invalid_file_type', 'รองรับเฉพาะไฟล์รูป PNG หรือ JPG'],
    [413, 'file_too_large', 'ไฟล์ใหญ่เกิน 10 MB'],
  ])('server %i %s is shown as Thai text', async (status, error, text) => {
    postResult = { status, body: { error } };
    const user = userEvent.setup();
    await open(user);
    pick('อัปโหลดรูปผัง', png());
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  test('a good PNG is uploaded and announced', async () => {
    const user = userEvent.setup();
    await open(user);
    pick('อัปโหลดรูปผัง', png());
    expect(await screen.findByText('อัปโหลดรูปผังแล้ว')).toBeInTheDocument();
    expect(posts().map((c) => c.url)).toEqual(['/api/rooms/1/plan2d']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('3D model upload (a draft: nothing is sent until บันทึก)', () => {
  const GLB_BYTES = [0x67, 0x6c, 0x54, 0x46, 0, 0, 0, 0];

  test('the model input accepts .html/.htm/.glb and is shown in 3D', async () => {
    const user = userEvent.setup();
    await open(user, '3d');
    expect(screen.getByLabelText('เลือกโมเดล 3D')).toHaveAttribute('accept', '.html,.htm,.glb');
  });

  test('g5 P28: the file pickers are our Thai "เลือกไฟล์…" button + the chosen name, not the browser English input', async () => {
    converter.glbBounds.mockResolvedValue({ min: { x: 0, z: 0 }, max: { x: 1, z: 1 } });
    const user = userEvent.setup();
    await open(user, '3d');
    expect(screen.getByRole('button', { name: 'เลือกไฟล์…' })).toBeInTheDocument();
    expect(screen.getByText('ยังไม่ได้เลือกไฟล์')).toBeInTheDocument();
    pick('เลือกโมเดล 3D', new File([new Uint8Array(GLB_BYTES)], 'room.glb'));
    await screen.findByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้');
    expect(screen.getByTestId('picked-file-name')).toHaveTextContent('room.glb');
  });

  test('g5 final: the "ตั้งค่ารูปผัง ▸" summary hides the browser marker so only one arrow shows (same as rules "ขั้นสูง")', async () => {
    const user = userEvent.setup();
    await open(user);
    const sum = screen.getByText('ตั้งค่ารูปผัง').closest('summary');
    expect(sum.className).toMatch(/list-none/);
    expect(sum.className).toMatch(/webkit-details-marker/);
  });

  test('the file panel is folded under "ตั้งค่าโมเดล" and opens by itself after a pick', async () => {
    converter.glbBounds.mockResolvedValue({ min: { x: 0, z: 0 }, max: { x: 1, z: 1 } });
    const user = userEvent.setup();
    await open(user, '3d');
    const panel = screen.getByText(/ตั้งค่าโมเดล/).closest('details');
    expect(panel).not.toHaveAttribute('open');
    pick('เลือกโมเดล 3D', new File([new Uint8Array(GLB_BYTES)], 'room.glb'));
    await screen.findByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้');
    await waitFor(() => expect(panel).toHaveAttribute('open'));
  });

  test('.glb: picking sends NOTHING; offsets come from its bounds as a draft; บันทึก then sends file + alignment in ONE request', async () => {
    converter.glbBounds.mockResolvedValue({ min: { x: -11.94, y: 0, z: -3.155 }, max: { x: 11.94, y: 3, z: 3.155 } });
    const user = userEvent.setup();
    await open(user, '3d');
    pick('เลือกโมเดล 3D', new File([new Uint8Array(GLB_BYTES)], 'room.glb'));
    expect(await screen.findByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้')).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(converter.convertHtmlToGlb).not.toHaveBeenCalled();
    await waitFor(() => expect(plan3d.room.model3d_offset_x).toBe(11.94));
    expect(plan3d.room.model3d_offset_z).toBe(3.155);
    expect(screen.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeInTheDocument();
    expect(screen.getByText(/มีโมเดลใหม่ที่ยังไม่บันทึก/)).toBeInTheDocument();

    await saveNow(user);
    await waitFor(() => expect(posts()).toHaveLength(1));
    const [p] = posts();
    expect(p.url).toBe('/api/rooms/1/model3d');
    expect(p.body.get('file').name).toBe('room.glb');
    expect(Object.fromEntries([...p.body.entries()].filter(([k]) => k !== 'file'))).toEqual({
      scale: '1', rotation_y: '0', offset_x: '11.94', offset_y: '0', offset_z: '3.155',
    });
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false); // alignment went with the upload, not after it
    expect(await screen.findByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeInTheDocument();
    expect(screen.getByTestId('toast')).toHaveTextContent('บันทึกการเปลี่ยนแปลงแล้ว: อัปโหลดโมเดล 3D 1');
  });

  test('picked but NOT saved: nothing was uploaded, so after a reload the room has no misplaced model', async () => {
    converter.glbBounds.mockResolvedValue({ min: { x: -2, y: 0, z: -1 } });
    const user = userEvent.setup();
    const first = render(<MemoryRouter><FloorplanPage /></MemoryRouter>);
    await screen.findByLabelText('เลือกศูนย์');
    await user.click(screen.getByRole('button', { name: '3D' }));
    await screen.findByTestId('plan3d');
    pick('เลือกโมเดล 3D', new File([new Uint8Array(GLB_BYTES)], 'room.glb'));
    await screen.findByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้');
    expect(plan3d.room.model3d_path).toBe('draft:1');
    // leaving now warns like any other draft edit (the guard is armed in an effect, so wait for it, not just for the render)
    await waitFor(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
    });
    first.unmount();
    // "reload": a fresh page loads the server state
    expect(posts()).toHaveLength(0);
    plan3d = null;
    await open(user, '3d');
    expect(plan3d.room.model3d_path).toBeNull();
    expect(screen.queryByLabelText('ขนาด')).not.toBeInTheDocument();
    expect(screen.getByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeInTheDocument();
  });

  test('ยกเลิกโมเดลที่เลือก drops the pick without touching the server', async () => {
    converter.glbBounds.mockResolvedValue({ min: { x: -2, y: 0, z: -1 } });
    const user = userEvent.setup();
    await open(user, '3d');
    pick('เลือกโมเดล 3D', new File([new Uint8Array(GLB_BYTES)], 'room.glb'));
    await screen.findByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้');
    await user.click(screen.getByRole('button', { name: 'ยกเลิกโมเดลที่เลือก' }));
    await waitFor(() => expect(plan3d.room.model3d_path).toBeNull());
    expect(screen.getByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  test('.html is converted in the browser (message says to press บันทึก); only a .glb ever reaches the server', async () => {
    let finish;
    converter.convertHtmlToGlb.mockImplementation(() => new Promise((r) => { finish = r; }));
    const user = userEvent.setup();
    await open(user, '3d');
    const html = new File(['<html><script>const scene = 1</script></html>'], 'ITSC Corner.html', { type: 'text/html' });
    pick('เลือกโมเดล 3D', html);
    expect(await screen.findByText('กำลังแปลงโมเดล 3D…')).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
    const glbBytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]).buffer;
    finish({ glb: glbBytes, bounds: { min: { x: -2, z: -1 } } });
    expect(await screen.findByText('แปลงไฟล์แล้ว — กด บันทึก เพื่อใช้โมเดลนี้')).toBeInTheDocument();
    expect(converter.convertHtmlToGlb).toHaveBeenCalledWith(expect.stringContaining('const scene'));
    expect(posts()).toHaveLength(0);
    expect(screen.queryByText('กำลังแปลงโมเดล 3D…')).not.toBeInTheDocument();
    await waitFor(() => expect(plan3d.room.model3d_offset_x).toBe(2));
    await saveNow(user);
    await waitFor(() => expect(posts()).toHaveLength(1));
    const sent = posts()[0].body.get('file');
    expect(sent.name).toBe('ITSC Corner.glb');
    expect(sent.size).toBe(8);
  });

  test('a conversion failure shows the Thai reason and keeps nothing in the draft', async () => {
    converter.convertHtmlToGlb.mockRejectedValue(Object.assign(new Error('x'), { thai: 'แปลงไฟล์ไม่สำเร็จ: ไม่พบฉาก 3D' }));
    const user = userEvent.setup();
    await open(user, '3d');
    pick('เลือกโมเดล 3D', new File(['<p/>'], 'x.html'));
    expect(await screen.findByRole('alert')).toHaveTextContent('แปลงไฟล์ไม่สำเร็จ: ไม่พบฉาก 3D');
    expect(posts()).toHaveLength(0);
    expect(screen.queryByText('กำลังแปลงโมเดล 3D…')).not.toBeInTheDocument();
    expect(screen.getByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeInTheDocument();
  });

  test('a converted model over 30 MB is refused before it can enter the draft', async () => {
    converter.convertHtmlToGlb.mockResolvedValue({ glb: { byteLength: 30 * 1024 * 1024 + 1 }, bounds: null });
    const user = userEvent.setup();
    await open(user, '3d');
    pick('เลือกโมเดล 3D', new File(['<p/>'], 'x.html'));
    expect(await screen.findByRole('alert')).toHaveTextContent('โมเดลใหญ่เกิน 30 MB');
    expect(posts()).toHaveLength(0);
    expect(screen.getByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeInTheDocument();
  });

  test('a wrong file type is refused in the browser', async () => {
    const user = userEvent.setup();
    await open(user, '3d');
    pick('เลือกโมเดล 3D', new File(['x'], 'model.obj'));
    expect(await screen.findByRole('alert')).toHaveTextContent('รองรับเฉพาะไฟล์ .html (three.js) หรือ .glb');
    expect(posts()).toHaveLength(0);
  });

  test.each([
    [400, 'invalid_file_type', 'รองรับเฉพาะไฟล์ .html (three.js) หรือ .glb'],
    [413, 'file_too_large', 'โมเดลใหญ่เกิน 30 MB'],
  ])('server %i %s when saving is shown as Thai text and the pick stays in the draft', async (status, error, text) => {
    postResult = { status, body: { error } };
    converter.glbBounds.mockResolvedValue(null);
    const user = userEvent.setup();
    await open(user, '3d');
    pick('เลือกโมเดล 3D', new File([new Uint8Array(GLB_BYTES)], 'm.glb'));
    await screen.findByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้');
    await saveNow(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByRole('alert')).toHaveTextContent('อัปโหลดโมเดล 3D m.glb พร้อมตำแหน่ง');
    expect(screen.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeInTheDocument();
  });
});

describe('3D model: alignment (draft) and delete', () => {
  const WITH_MODEL = { ...BASE, model3d_path: 'm.glb', model3d_scale: 1, model3d_rotation_y: 0, model3d_offset_x: 0, model3d_offset_z: 0 };

  test('no alignment controls without a model', async () => {
    const user = userEvent.setup();
    await open(user, '3d');
    expect(screen.queryByLabelText('ขนาด')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ลบโมเดล 3D' })).not.toBeInTheDocument();
  });

  test('typing changes the 3D view live; nothing is written until บันทึก', async () => {
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    const scale = screen.getByLabelText('ขนาด');
    await user.clear(scale);
    await user.type(scale, '2.5');
    await waitFor(() => expect(plan3d.room.model3d_scale).toBe(2.5));
    fireEvent.change(screen.getByLabelText('หมุน (องศา)'), { target: { value: '90' } });
    fireEvent.change(screen.getByLabelText('เลื่อน X (ม.)'), { target: { value: '1.5' } });
    fireEvent.change(screen.getByLabelText('เลื่อน Y (ม.)'), { target: { value: '-2' } });
    await waitFor(() => expect(plan3d.room).toMatchObject({ model3d_scale: 2.5, model3d_rotation_y: 90, model3d_offset_x: 1.5, model3d_offset_z: -2 }));
    expect(screen.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);

    await saveNow(user);
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch.url).toBe('/api/rooms/1');
    expect(JSON.parse(patch.body)).toEqual({ model3d_scale: 2.5, model3d_rotation_y: 90, model3d_offset_x: 1.5, model3d_offset_z: -2 });
    expect(await screen.findByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeInTheDocument();
    expect(plan3d.room.model3d_scale).toBe(2.5);
  });

  test('ย้อนกลับ and ยกเลิกการแก้ไขทั้งหมด undo the alignment', async () => {
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    fireEvent.change(screen.getByLabelText('ขนาด'), { target: { value: '3' } });
    await waitFor(() => expect(plan3d.room.model3d_scale).toBe(3));
    await user.click(screen.getByRole('button', { name: 'ย้อนกลับ' }));
    await waitFor(() => expect(plan3d.room.model3d_scale).toBe(1));
    expect(screen.getByLabelText('ขนาด')).toHaveValue(1);
    fireEvent.change(screen.getByLabelText('เลื่อน X (ม.)'), { target: { value: '4' } });
    await user.click(screen.getByRole('button', { name: 'ยกเลิกการแก้ไขทั้งหมด' }));
    await answerDialog(user, 'ยกเลิกการแก้ไข');
    await waitFor(() => expect(plan3d.room.model3d_offset_x).toBe(0));
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  test('values the server rejects (scale <= 0) are not applied', async () => {
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    fireEvent.change(screen.getByLabelText('ขนาด'), { target: { value: '0' } });
    expect(plan3d.room.model3d_scale).toBe(1);
    expect(screen.getByLabelText('ขนาด')).toHaveAttribute('aria-invalid', 'true');
  });

  test('ลบโมเดล 3D: confirm -> DELETE model3d -> falls back (no model, no alignment controls)', async () => {
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    fireEvent.change(screen.getByLabelText('ขนาด'), { target: { value: '3' } });
    await user.click(screen.getByRole('button', { name: 'ลบโมเดล 3D' }));
    expect(dialog()).toHaveTextContent('ลบโมเดล 3D นี้?');
    expect(window.confirm).not.toHaveBeenCalled();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await answerDialog(user, 'ลบโมเดล 3D');
    expect(await screen.findByText('ลบโมเดล 3D แล้ว')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/rooms/1/model3d')).toBe(true);
    await waitFor(() => expect(plan3d.room.model3d_path).toBeNull());
    expect(screen.queryByLabelText('ขนาด')).not.toBeInTheDocument();
    // the alignment edit of the deleted model is dropped from the draft
    expect(screen.getByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeInTheDocument();
  });

  test('cancelling the confirm keeps the model', async () => {
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    await user.click(screen.getByRole('button', { name: 'ลบโมเดล 3D' }));
    await answerDialog(user, 'ยกเลิก');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(within(screen.getByRole('group', { name: 'ปรับตำแหน่งโมเดล 3D' })).getByLabelText('ขนาด')).toBeInTheDocument();
  });
});

describe('3D model: replacing, floor and re-aligning', () => {
  const WITH_MODEL = { ...BASE, model3d_path: 'm.glb', model3d_scale: 1, model3d_rotation_y: 0, model3d_offset_x: 0, model3d_offset_y: 0, model3d_offset_z: 0 };
  const glb = () => new File([new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0, 0, 0, 0])], 'new.glb');
  const BOUNDS = { min: { x: -2, y: 0.5, z: -1 }, max: { x: 4, y: 3, z: 3 } };

  test('upload puts the lowest point on the floor too (offset_y) and shows the height field', async () => {
    converter.glbBounds.mockResolvedValue(BOUNDS);
    const user = userEvent.setup();
    await open(user, '3d');
    pick('เลือกโมเดล 3D', glb());
    expect(await screen.findByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้')).toBeInTheDocument();
    await waitFor(() => expect(plan3d.room).toMatchObject({ model3d_offset_x: 2, model3d_offset_y: -0.5, model3d_offset_z: 1 }));
    expect(screen.getByLabelText('ยก/ลดความสูง (ม.)')).toHaveValue(-0.5);
  });

  test('the height field is a draft like the others and is saved with บันทึก', async () => {
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    fireEvent.change(screen.getByLabelText('ยก/ลดความสูง (ม.)'), { target: { value: '-0.4' } });
    await waitFor(() => expect(plan3d.room.model3d_offset_y).toBe(-0.4));
    await saveNow(user);
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === 'PATCH').body)).toEqual({ model3d_offset_y: -0.4 });
  });

  test('picking over a model with unsaved alignment asks first (shared dialog); cancelling changes nothing', async () => {
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    fireEvent.change(screen.getByLabelText('ขนาด'), { target: { value: '2.5' } });
    await waitFor(() => expect(plan3d.room.model3d_scale).toBe(2.5));
    pick('เลือกโมเดล 3D', glb());
    expect(await screen.findByRole('dialog')).toHaveTextContent('ยังไม่บันทึก');
    expect(window.confirm).not.toHaveBeenCalled();
    await answerDialog(user, 'ยกเลิก');
    expect(posts()).toHaveLength(0);
    expect(plan3d.room.model3d_scale).toBe(2.5); // the old alignment is still there
    expect(plan3d.room.model3d_path).toBe('m.glb');
  });

  test('confirming the question replaces the model in the draft; no question when the old model has no unsaved alignment', async () => {
    converter.glbBounds.mockResolvedValue(BOUNDS);
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    pick('เลือกโมเดล 3D', glb());
    expect(await screen.findByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('ขนาด'), { target: { value: '3' } });
    pick('เลือกโมเดล 3D', glb());
    await answerDialog(user, 'เปลี่ยนโมเดล');
    await waitFor(() => expect(plan3d.room.model3d_scale).toBe(1));
    expect(posts()).toHaveLength(0);
  });

  test('picking twice in a row asks nothing: the auto-placement of the first pick is not an unsaved edit', async () => {
    converter.glbBounds.mockResolvedValue(BOUNDS);
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    pick('เลือกโมเดล 3D', glb());
    expect(await screen.findByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้')).toBeInTheDocument();
    pick('เลือกโมเดล 3D', glb());
    await waitFor(() => expect(plan3d.room.model3d_path).toBe('draft:2'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  test('replacing a model is ONE undo step', async () => {
    converter.glbBounds.mockResolvedValue(BOUNDS);
    room = { ...WITH_MODEL };
    const user = userEvent.setup();
    await open(user, '3d');
    fireEvent.change(screen.getByLabelText('ขนาด'), { target: { value: '2.5' } });
    await waitFor(() => expect(plan3d.room.model3d_scale).toBe(2.5));
    pick('เลือกโมเดล 3D', glb());
    await answerDialog(user, 'เปลี่ยนโมเดล'); // the old model has an unsaved alignment
    await waitFor(() => expect(plan3d.room.model3d_offset_x).toBe(2));
    expect(plan3d.room.model3d_scale).toBe(1);
    await user.click(screen.getByRole('button', { name: 'ย้อนกลับ' }));
    await waitFor(() => expect(plan3d.room.model3d_scale).toBe(2.5)); // one click is enough to see something happen
    expect(plan3d.room.model3d_offset_x).toBe(0);
  });

  test('จัดให้อยู่มุม 0,0 อีกครั้ง uses the CURRENT scale and rotation (a draft; nothing is saved)', async () => {
    converter.glbBounds.mockResolvedValue(BOUNDS);
    room = { ...WITH_MODEL, model3d_scale: 2, model3d_rotation_y: 90 };
    const user = userEvent.setup();
    await open(user, '3d');
    await user.click(screen.getByRole('button', { name: 'จัดให้อยู่มุม 0,0 อีกครั้ง' }));
    // scale 2, 90°: x' = 2z in [-2,6], z' = -2x in [-8,4], y floor = -0.5 * 2
    await waitFor(() => expect(plan3d.room).toMatchObject({ model3d_offset_x: 2, model3d_offset_y: -1, model3d_offset_z: 8 }));
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(screen.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeInTheDocument();
  });

  test('the align-again button is for admins with a model only', async () => {
    const user = userEvent.setup();
    await open(user, '3d');
    expect(screen.queryByRole('button', { name: 'จัดให้อยู่มุม 0,0 อีกครั้ง' })).not.toBeInTheDocument();
  });

  test('progress text for file work is never "กำลังบันทึก..." (that is the draft)', async () => {
    let release;
    room = { ...BASE, plan2d_path: 'p.png' };
    const f = fetch;
    vi.stubGlobal('fetch', vi.fn((url, init = {}) => (init.method === 'DELETE' ? new Promise((r) => { release = () => r({ ok: true, status: 204, json: async () => ({}) }); }) : f(url, init))));
    const user = userEvent.setup();
    await open(user);
    await user.click(screen.getByRole('button', { name: 'ลบรูปผัง' }));
    await answerDialog(user, 'ลบรูปผัง');
    expect(await screen.findByRole('status')).toHaveTextContent('กำลังลบ…');
    expect(screen.queryByText('กำลังบันทึก...')).not.toBeInTheDocument();
    release();
  });
});
