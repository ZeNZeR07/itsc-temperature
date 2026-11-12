import { test, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AppLayout from './AppLayout.jsx';
import SystemPage from '../pages/admin/SystemPage.jsx';

vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => globalThis.__user,
}));
vi.mock('../hooks/useSocket.js', () => ({
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useSocket: () => {},
}));

function renderAs(role, path = '/admin/rooms', displayName = 'ทดสอบ') {
  globalThis.__user = { user: { displayName, role }, logout: vi.fn() };
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/admin/rooms" element={<p>หน้าตั้งค่าศูนย์</p>} />
          <Route path="/admin/rooms/:id" element={<p>หน้าศูนย์ 1</p>} />
          <Route path="/admin/users" element={<p>หน้าผู้ใช้</p>} />
          <Route path="/admin/telegram" element={<p>หน้า Telegram</p>} />
          <Route path="/admin/gateways" element={<p>หน้า Gateway</p>} />
          <Route path="/admin/gateways/install" element={<p>หน้าติดตั้ง gateway</p>} />
          <Route path="/admin/gateways/:id" element={<p>หน้าตั้งค่า gateway</p>} />
          <Route path="/admin/system" element={<SystemPage />} />
          <Route path="/history" element={<p>หน้าประวัติ</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('viewer does not get จัดการ or สอบเทียบเซนเซอร์ menu items', () => {
  const { container } = renderAs('viewer');
  expect(screen.queryByText('จัดการ')).not.toBeInTheDocument();
  expect(container.textContent).not.toContain('สอบเทียบ');
  expect(screen.getByRole('link', { name: 'ภาพรวม' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'ผังห้อง' })).toBeInTheDocument();
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('viewer on an admin route sees the forbidden message', () => {
  renderAs('viewer');
  expect(screen.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeInTheDocument();
  expect(screen.queryByText('หน้าตั้งค่าศูนย์')).not.toBeInTheDocument();
  // same way out as the 404 page
  expect(screen.getByRole('link', { name: 'กลับหน้าภาพรวม' })).toHaveAttribute('href', '/');
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('admin sees admin menus and the page', () => {
  renderAs('admin');
  expect(screen.getByRole('navigation', { name: 'เมนูจัดการ' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'เซนเซอร์' })).toBeInTheDocument();
  expect(screen.getByText('หน้าตั้งค่าศูนย์')).toBeInTheDocument();
  expect(screen.getByText('เชื่อมต่อแล้ว')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'ออกจากระบบ' })).toBeInTheDocument();
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('menu labels are Thai and admin items are grouped', () => {
  const { container } = renderAs('admin');
  for (const en of ['Dashboard', 'Calibration', 'Audit log']) expect(container.textContent).not.toContain(en);
  const admin = screen.getByRole('navigation', { name: 'เมนูจัดการ' });
  const group = (name) => within(admin).getByRole('group', { name });
  // sensor settings live inside each centre's settings now, so there is no separate อุปกรณ์ item
  expect(within(group('ศูนย์และเซนเซอร์')).getAllByRole('link').map((a) => a.textContent)).toEqual(['ตั้งค่าศูนย์', 'เซนเซอร์']);
  expect(within(admin).queryByRole('link', { name: 'อุปกรณ์' })).not.toBeInTheDocument();
  expect(within(group('การแจ้งเตือน')).getAllByRole('link').map((a) => a.textContent)).toEqual(['กฎแจ้งเตือน', 'Telegram']);
  expect(within(group('ระบบ')).getAllByRole('link').map((a) => a.textContent)).toEqual(['ผู้ใช้', 'สถานะระบบ', 'Gateway', 'บันทึกการใช้งาน']);
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('the current page is marked active', () => {
  renderAs('admin');
  expect(screen.getByRole('link', { name: 'ตั้งค่าศูนย์' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'ภาพรวม' })).not.toHaveAttribute('aria-current');
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('ตั้งค่าศูนย์ stays active on a single centre page', () => {
  renderAs('admin', '/admin/rooms/1');
  expect(screen.getByText('หน้าศูนย์ 1')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'ตั้งค่าศูนย์' })).toHaveAttribute('aria-current', 'page');
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('mobile menu button toggles the menu and closes after navigating', async () => {
  const user = userEvent.setup();
  renderAs('staff', '/admin/rooms');
  const btn = screen.getByRole('button', { name: 'เมนู' });
  expect(btn).toHaveAttribute('aria-expanded', 'false');
  await user.click(btn);
  expect(btn).toHaveAttribute('aria-expanded', 'true');
  await user.click(screen.getByRole('link', { name: 'ประวัติ' }));
  expect(screen.getByText('หน้าประวัติ')).toBeInTheDocument();
  expect(btn).toHaveAttribute('aria-expanded', 'false');
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('staff sees the จัดการ menu read-only but not ผู้ใช้ or Telegram', () => {
  renderAs('staff');
  const admin = screen.getByRole('navigation', { name: 'เมนูจัดการ' });
  expect(within(admin).getByRole('link', { name: 'เซนเซอร์' })).toBeInTheDocument();
  expect(within(admin).getByRole('link', { name: 'ตั้งค่าศูนย์' })).toBeInTheDocument();
  expect(within(admin).getByRole('link', { name: 'กฎแจ้งเตือน' })).toBeInTheDocument();
  expect(within(admin).getByRole('link', { name: 'สถานะระบบ' })).toBeInTheDocument();
  expect(within(admin).getByRole('link', { name: 'Gateway' })).toBeInTheDocument();
  expect(within(admin).getByRole('link', { name: 'บันทึกการใช้งาน' })).toBeInTheDocument();
  expect(within(admin).queryByRole('link', { name: 'ผู้ใช้' })).not.toBeInTheDocument();
  expect(within(admin).queryByRole('link', { name: 'Telegram' })).not.toBeInTheDocument();
  expect(screen.getByText('หน้าตั้งค่าศูนย์')).toBeInTheDocument();
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('staff typing /admin/users or /admin/telegram gets the forbidden page', () => {
  for (const path of ['/admin/users', '/admin/telegram']) {
    const { unmount } = renderAs('staff', path);
    expect(screen.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeInTheDocument();
    unmount();
  }
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('admin menu still has ผู้ใช้ and Telegram', () => {
  renderAs('admin');
  const admin = screen.getByRole('navigation', { name: 'เมนูจัดการ' });
  expect(within(admin).getByRole('link', { name: 'ผู้ใช้' })).toBeInTheDocument();
  expect(within(admin).getByRole('link', { name: 'Telegram' })).toBeInTheDocument();
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('staff opens สถานะระบบ through the layout and the page only offers รีเฟรช', async () => {
  const body = {
    mqtt: { connected: true, lastMessageAt: Date.now(), received: 1, rejected: 0, invalid: 0 },
    gateways: [], db: { sizeBytes: 1024, rawRows: 1, m1Rows: 1 }, storage: { pendingWrites: 0 },
    notifier: { pending: 0, tokenConfigured: true, chatConfigured: true }, backup: { lastFile: null, lastAt: null },
    snapshots: { count: 0 }, uptimeS: 10, version: '0.1.0',
  };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })));
  try {
    renderAs('staff', '/admin/system');
    expect(await screen.findByText('MQTT')).toBeInTheDocument();
    expect(screen.queryByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).not.toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(within(main).getAllByRole('button').map((b) => b.textContent.trim())).toEqual(['รีเฟรช']);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the role is a small badge; a name that already ends with the role in brackets is not repeated', () => {
  renderAs('staff', '/admin/rooms', 'พี่นุ่น (เจ้าหน้าที่)');
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByText('พี่นุ่น')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\(เจ้าหน้าที่\)/);
});

test('t14: the gateway list is readable by staff, but install and per-gateway settings (flash, remote commands) are admin only', () => {
  for (const path of ['/admin/gateways/install', '/admin/gateways/3']) {
    const staff = renderAs('staff', path);
    expect(screen.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeInTheDocument();
    // an admin-only page must not claim it is open to staff
    expect(screen.getByText('หน้านี้สำหรับผู้ดูแลระบบเท่านั้น')).toBeInTheDocument();
    expect(screen.queryByText(/เจ้าหน้าที่และผู้ดูแลระบบ/)).not.toBeInTheDocument();
    staff.unmount();
    const viewer = renderAs('viewer', path);
    expect(screen.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeInTheDocument();
    viewer.unmount();
    const admin = renderAs('admin', path);
    expect(screen.queryByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).not.toBeInTheDocument();
    admin.unmount();
  }
  renderAs('staff', '/admin/gateways');
  expect(screen.getByText('หน้า Gateway')).toBeInTheDocument();
});

test('g5 P20: on a phone the long จัดการ list is folded behind one heading until asked, and folds again after navigating', async () => {
  const user = userEvent.setup();
  renderAs('admin', '/admin/rooms');
  await user.click(screen.getByRole('button', { name: 'เมนู' }));
  const toggle = screen.getByRole('button', { name: 'จัดการ' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const groups = document.getElementById('manage-groups');
  expect(groups.className).toMatch(/\bhidden\b/); // folded on a phone ...
  expect(groups.className).toMatch(/md:contents/); // ... always laid out inline from md up
  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(groups.className).not.toMatch(/\bhidden\b/);
  await user.click(screen.getByRole('link', { name: 'ประวัติ' }));
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
});
