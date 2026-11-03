import { test, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AppLayout from './AppLayout.jsx';

vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => globalThis.__user,
}));
vi.mock('../hooks/useSocket.js', () => ({
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
}));

function renderAs(role, path = '/admin/devices') {
  globalThis.__user = { user: { displayName: 'ทดสอบ', role }, logout: vi.fn() };
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/admin/devices" element={<p>หน้าอุปกรณ์</p>} />
          <Route path="/history" element={<p>หน้าประวัติ</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

test('viewer does not get จัดการ or สอบเทียบเซนเซอร์ menu items', () => {
  const { container } = renderAs('viewer');
  expect(screen.queryByText('จัดการ')).not.toBeInTheDocument();
  expect(container.textContent).not.toContain('สอบเทียบ');
  expect(screen.getByRole('link', { name: 'ภาพรวม' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'ผังห้อง' })).toBeInTheDocument();
});

test('viewer on an admin route sees the forbidden message', () => {
  renderAs('viewer');
  expect(screen.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeInTheDocument();
  expect(screen.queryByText('หน้าอุปกรณ์')).not.toBeInTheDocument();
});

test('admin sees admin menus and the page', () => {
  renderAs('admin');
  expect(screen.getByText('จัดการ')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'สอบเทียบเซนเซอร์' })).toBeInTheDocument();
  expect(screen.getByText('หน้าอุปกรณ์')).toBeInTheDocument();
  expect(screen.getByText('เชื่อมต่อแล้ว')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'ออกจากระบบ' })).toBeInTheDocument();
});

test('menu labels are Thai and admin items are grouped', () => {
  const { container } = renderAs('admin');
  for (const en of ['Dashboard', 'Calibration', 'Audit log']) expect(container.textContent).not.toContain(en);
  const admin = screen.getByRole('navigation', { name: 'เมนูจัดการ' });
  const group = (name) => within(admin).getByRole('group', { name });
  expect(within(group('อุปกรณ์และห้อง')).getAllByRole('link').map((a) => a.textContent)).toEqual(['อุปกรณ์', 'ห้อง/แอร์', 'สอบเทียบเซนเซอร์']);
  expect(within(group('การแจ้งเตือน')).getAllByRole('link').map((a) => a.textContent)).toEqual(['กฎแจ้งเตือน', 'Telegram']);
  expect(within(group('ระบบ')).getAllByRole('link').map((a) => a.textContent)).toEqual(['ผู้ใช้', 'สถานะระบบ', 'บันทึกการใช้งาน']);
});

test('the current page is marked active', () => {
  renderAs('admin');
  expect(screen.getByRole('link', { name: 'อุปกรณ์' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'ภาพรวม' })).not.toHaveAttribute('aria-current');
});

test('mobile menu button toggles the menu and closes after navigating', async () => {
  const user = userEvent.setup();
  renderAs('staff', '/admin/devices');
  const btn = screen.getByRole('button', { name: 'เมนู' });
  expect(btn).toHaveAttribute('aria-expanded', 'false');
  await user.click(btn);
  expect(btn).toHaveAttribute('aria-expanded', 'true');
  await user.click(screen.getByRole('link', { name: 'ประวัติ' }));
  expect(screen.getByText('หน้าประวัติ')).toBeInTheDocument();
  expect(btn).toHaveAttribute('aria-expanded', 'false');
});
