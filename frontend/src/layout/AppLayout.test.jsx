import { test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AppLayout from './AppLayout.jsx';

vi.mock('../auth/AuthContext.jsx', () => ({
  useAuth: () => globalThis.__user,
}));
vi.mock('../hooks/useSocket.js', () => ({
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
}));

function renderAs(role) {
  globalThis.__user = { user: { displayName: 'ทดสอบ', role }, logout: vi.fn() };
  return render(
    <MemoryRouter initialEntries={['/admin/devices']}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/admin/devices" element={<p>หน้าอุปกรณ์</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

test('viewer does not get จัดการ or Calibration menu items', () => {
  renderAs('viewer');
  expect(screen.queryByText('จัดการ')).not.toBeInTheDocument();
  expect(screen.queryByText('Calibration')).not.toBeInTheDocument();
  expect(screen.getByText('Dashboard')).toBeInTheDocument();
  expect(screen.getByText('ผังห้อง')).toBeInTheDocument();
});

test('viewer on an admin route sees the forbidden message', () => {
  renderAs('viewer');
  expect(screen.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeInTheDocument();
  expect(screen.queryByText('หน้าอุปกรณ์')).not.toBeInTheDocument();
});

test('admin sees admin menus and the page', () => {
  renderAs('admin');
  expect(screen.getByText('จัดการ')).toBeInTheDocument();
  expect(screen.getByText('Calibration')).toBeInTheDocument();
  expect(screen.getByText('หน้าอุปกรณ์')).toBeInTheDocument();
  expect(screen.getByText('เชื่อมต่อแล้ว')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'ออกจากระบบ' })).toBeInTheDocument();
});
