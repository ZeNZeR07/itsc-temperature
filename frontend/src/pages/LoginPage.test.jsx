import { test, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthProvider } from '../auth/AuthContext.jsx';
import LoginPage from './LoginPage.jsx';

const json = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

function mockFetch(loginStatus, loginBody) {
  const fn = vi.fn(async (url) => {
    if (url === '/api/auth/me') return json(401, { error: 'unauthenticated' });
    if (url === '/api/auth/login') return json(loginStatus, loginBody);
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

async function submit() {
  render(
    <AuthProvider>
      <LoginPage />
    </AuthProvider>,
  );
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('ชื่อผู้ใช้'), 'admin');
  await user.type(screen.getByLabelText('รหัสผ่าน'), 'wrong-password');
  await user.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }));
}

test('shows the Thai headings and fields', async () => {
  mockFetch(401, { error: 'invalid_credentials' });
  render(
    <AuthProvider>
      <LoginPage />
    </AuthProvider>,
  );
  expect(await screen.findByText('เข้าสู่ระบบ ITSC')).toBeInTheDocument();
  expect(screen.getByText('Temperature Monitoring')).toBeInTheDocument();
});

test('401 shows invalid credentials message', async () => {
  mockFetch(401, { error: 'invalid_credentials' });
  await submit();
  expect(await screen.findByText('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง')).toBeInTheDocument();
});

test('429 shows rate limit message', async () => {
  mockFetch(429, { error: 'rate_limited' });
  await submit();
  expect(await screen.findByText('พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอสักครู่')).toBeInTheDocument();
});

test('login posts JSON with credentials included', async () => {
  const fn = mockFetch(401, { error: 'invalid_credentials' });
  await submit();
  await screen.findByText('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
  const call = fn.mock.calls.find((c) => c[0] === '/api/auth/login');
  expect(call[1]).toMatchObject({ method: 'POST', credentials: 'include' });
  expect(JSON.parse(call[1].body)).toEqual({ username: 'admin', password: 'wrong-password' });
});
