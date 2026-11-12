import { test, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App.jsx';

vi.mock('./hooks/useSocket.js', () => ({
  useSocket: () => {},
  useSocketStatus: () => ({ connected: true, fallbackPolling: false }),
  useFallbackPolling: () => {},
  disconnectSocket: () => {},
}));

const json = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

function mockMe(user) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === '/api/auth/me') return user ? json(200, { user }) : json(401, { error: 'unauthenticated' });
    if (url === '/api/auth/logout') return { ok: true, status: 204, json: async () => { throw new Error('no body'); }, text: async () => '' };
    return json(200, {});
  }));
}

afterEach(() => vi.unstubAllGlobals());

test('an unknown address shows ไม่พบหน้านี้ with a way back, not a blank page', async () => {
  mockMe({ id: 3, username: 'v', displayName: 'Viewer', role: 'viewer', active: true });
  window.history.pushState({}, '', '/settings');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'ไม่พบหน้านี้' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'กลับหน้าภาพรวม' })).toHaveAttribute('href', '/');
  window.history.pushState({}, '', '/');
});

test('unauthenticated users see the login page', async () => {
  mockMe(null);
  render(<App />);
  expect(await screen.findByText('เข้าสู่ระบบ ITSC')).toBeInTheDocument();
});

test('viewer: name + role in top bar, no จัดการ/สอบเทียบเซนเซอร์ in the DOM', async () => {
  mockMe({ id: 3, username: 'v', displayName: 'นพคุณ ชมภูไชยเกิด', role: 'viewer', active: true });
  const { container } = render(<App />);
  expect(await screen.findByText('นพคุณ ชมภูไชยเกิด')).toBeInTheDocument();
  expect(screen.getByTestId('role-badge')).toHaveTextContent('ผู้เข้าชม');
  expect(container.textContent).not.toContain('จัดการ');
  expect(container.textContent).not.toContain('สอบเทียบ');
  expect(container.textContent).not.toContain('Calibration');
});

test('staff label is เจ้าหน้าที่; จัดการ menu is read-only without ผู้ใช้ and Telegram', async () => {
  mockMe({ id: 2, username: 's', displayName: 'S', role: 'staff', active: true });
  render(<App />);
  expect(await screen.findByText('S')).toBeInTheDocument();
  expect(screen.getByTestId('role-badge')).toHaveTextContent('เจ้าหน้าที่');
  expect(screen.getByRole('navigation', { name: 'เมนูจัดการ' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'ผู้ใช้' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Telegram' })).not.toBeInTheDocument();
});

test('admin sees จัดการ menu', async () => {
  mockMe({ id: 1, username: 'a', displayName: 'Admin', role: 'admin', active: true });
  render(<App />);
  expect(await screen.findByText('Admin')).toBeInTheDocument();
  expect(screen.getByTestId('role-badge')).toHaveTextContent('ผู้ดูแลระบบ');
  expect(screen.getByRole('navigation', { name: 'เมนูจัดการ' })).toBeInTheDocument();
});

test('logout returns to the login page', async () => {
  mockMe({ id: 1, username: 'a', displayName: 'Admin', role: 'admin', active: true });
  render(<App />);
  await userEvent.setup().click(await screen.findByRole('button', { name: 'ออกจากระบบ' }));
  expect(await screen.findByText('เข้าสู่ระบบ ITSC')).toBeInTheDocument();
});

test('the old /admin/devices address redirects to เซนเซอร์ (/admin/sensors)', async () => {
  mockMe({ id: 1, username: 'a', displayName: 'Admin', role: 'admin', active: true });
  window.history.pushState({}, '', '/admin/devices');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'เซนเซอร์' })).toBeInTheDocument();
  expect(window.location.pathname).toBe('/admin/sensors');
  window.history.pushState({}, '', '/');
});
