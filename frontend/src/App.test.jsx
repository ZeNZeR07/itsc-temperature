import { test, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App.jsx';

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
    throw new Error(`unexpected ${url}`);
  }));
}

afterEach(() => vi.unstubAllGlobals());

test('unauthenticated users see the login page', async () => {
  mockMe(null);
  render(<App />);
  expect(await screen.findByText('เข้าสู่ระบบ ITSC')).toBeInTheDocument();
});

test('viewer: greeting + role label, no จัดการผู้ใช้ in the DOM', async () => {
  mockMe({ id: 3, username: 'v', displayName: 'นพคุณ ชมภูไชยเกิด', role: 'viewer', active: true });
  const { container } = render(<App />);
  expect(await screen.findByText('สวัสดี, นพคุณ ชมภูไชยเกิด')).toBeInTheDocument();
  expect(screen.getByText('สิทธิ์: ผู้เข้าชม')).toBeInTheDocument();
  expect(screen.queryByText('จัดการผู้ใช้')).not.toBeInTheDocument();
  expect(container.textContent).not.toContain('จัดการผู้ใช้');
});

test('staff label is เจ้าหน้าที่ and has no admin badge', async () => {
  mockMe({ id: 2, username: 's', displayName: 'S', role: 'staff', active: true });
  render(<App />);
  expect(await screen.findByText('สิทธิ์: เจ้าหน้าที่')).toBeInTheDocument();
  expect(screen.queryByText('จัดการผู้ใช้')).not.toBeInTheDocument();
});

test('admin sees จัดการผู้ใช้', async () => {
  mockMe({ id: 1, username: 'a', displayName: 'Admin', role: 'admin', active: true });
  render(<App />);
  expect(await screen.findByText('สิทธิ์: admin')).toBeInTheDocument();
  expect(screen.getByText('จัดการผู้ใช้')).toBeInTheDocument();
});

test('logout returns to the login page', async () => {
  mockMe({ id: 1, username: 'a', displayName: 'Admin', role: 'admin', active: true });
  render(<App />);
  await userEvent.setup().click(await screen.findByRole('button', { name: 'ออกจากระบบ' }));
  expect(await screen.findByText('เข้าสู่ระบบ ITSC')).toBeInTheDocument();
});
