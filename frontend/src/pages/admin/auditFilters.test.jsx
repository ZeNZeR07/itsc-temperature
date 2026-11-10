import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AuditPage, { actionLabel } from './AuditPage.jsx';

vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role: 'admin' } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
const params = (url) => new URL(url, 'http://x').searchParams;
const auditCalls = () => calls.filter((c) => c.startsWith('/api/audit?'));
const lastAudit = () => params(auditCalls().at(-1));
const entry = (id, action = 'rules.update') => ({ id, at: Date.UTC(2026, 10, 3, 3, 0), user_id: 1, username: 'admin', display_name: 'ผู้ดูแล', ip: null, action, detail: null });

let entries;
beforeEach(() => {
  calls.length = 0;
  entries = [entry(5)];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    calls.push(url);
    if (url === '/api/audit/filters') {
      return res(200, {
        actions: ['auth.login_success', 'devices.gateway.delete', 'devices.gateway.retire', 'floorplan.1.upload', 'rules.update', 'some.new_action'],
        users: [{ id: 7, username: 'somchai', display_name: 'สมชาย' }],
      });
    }
    if (url.startsWith('/api/audit')) return res(200, { entries: typeof entries === 'function' ? entries(url) : entries });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function ready() {
  const action = await screen.findByLabelText('การกระทำ');
  await waitFor(() => expect(within(action).getByRole('option', { name: /แก้ไขกฎแจ้งเตือน/ })).toBeInTheDocument());
  return action;
}

test('action dropdown lists known actions in Thai (unknown ones as raw codes) and filters server-side', async () => {
  const user = userEvent.setup();
  render(<AuditPage />);
  const sel = await ready();
  expect(within(sel).getByRole('option', { name: 'ทั้งหมด' })).toBeInTheDocument();
  expect(within(sel).getByRole('option', { name: 'เข้าสู่ระบบ' })).toBeInTheDocument();
  // the English code is only a tooltip, never part of the visible label
  expect(within(sel).queryByRole('option', { name: /auth\.login_success/ })).not.toBeInTheDocument();
  expect(within(sel).getByRole('option', { name: /อัปโหลดไฟล์ผังห้อง/ })).toBeInTheDocument();
  expect(within(sel).getByRole('option', { name: /some\.new_action/ })).toBeInTheDocument();
  await user.selectOptions(sel, 'rules.update');
  await waitFor(() => expect(lastAudit().get('action')).toBe('rules.update'));
  expect(lastAudit().get('before')).toBeNull();
});

test('action dropdown still offers the known actions when the filters endpoint fails', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    calls.push(url);
    if (url === '/api/audit/filters') return res(500, {});
    return res(200, { entries });
  }));
  render(<AuditPage />);
  const sel = await screen.findByLabelText('การกระทำ');
  expect(within(sel).getByRole('option', { name: /แก้ไขกฎแจ้งเตือน/ })).toBeInTheDocument();
  expect(await screen.findByRole('table')).toBeInTheDocument();
});

test('user dropdown filters by user_id', async () => {
  const user = userEvent.setup();
  render(<AuditPage />);
  const sel = await screen.findByLabelText('ผู้ใช้');
  await waitFor(() => expect(within(sel).getByRole('option', { name: 'สมชาย (somchai)' })).toBeInTheDocument());
  await user.selectOptions(sel, '7');
  await waitFor(() => expect(lastAudit().get('user_id')).toBe('7'));
});

test('date range sends from/to as Asia/Bangkok day boundaries (inclusive end of day)', async () => {
  const user = userEvent.setup();
  render(<AuditPage />);
  await user.type(await screen.findByLabelText('ตั้งแต่วันที่'), '2026-11-02');
  await user.type(screen.getByLabelText('ถึงวันที่'), '2026-11-03');
  await waitFor(() => expect(lastAudit().get('to')).not.toBeNull());
  expect(Number(lastAudit().get('from'))).toBe(Date.parse('2026-11-02T00:00:00+07:00'));
  expect(Number(lastAudit().get('to'))).toBe(Date.parse('2026-11-03T23:59:59.999+07:00'));
});

test('an end date before the start date shows a message and is not sent to the server', async () => {
  const user = userEvent.setup();
  render(<AuditPage />);
  await user.type(await screen.findByLabelText('ตั้งแต่วันที่'), '2026-11-05');
  await user.type(screen.getByLabelText('ถึงวันที่'), '2026-11-01');
  expect(await screen.findByText('วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น')).toBeInTheDocument();
  expect(auditCalls().some((c) => params(c).get('to') !== null)).toBe(false);
});

test('filters are kept when loading more, and "ล้างตัวกรอง" resets them and the cursor', async () => {
  const user = userEvent.setup();
  entries = (url) => {
    const before = Number(params(url).get('before') ?? 1000);
    const n = before === 1000 ? 100 : 5;
    return Array.from({ length: n }, (_, i) => entry(before - 1 - i));
  };
  render(<AuditPage />);
  const sel = await ready();
  await user.selectOptions(sel, 'rules.update');
  await screen.findAllByTitle('rules.update');
  await user.click(await screen.findByRole('button', { name: 'โหลดเพิ่ม' }));
  await waitFor(() => expect(lastAudit().get('before')).toBe('900'));
  expect(lastAudit().get('action')).toBe('rules.update');
  await user.click(screen.getByRole('button', { name: 'ล้างตัวกรอง' }));
  await waitFor(() => expect(lastAudit().get('action')).toBeNull());
  expect(lastAudit().get('before')).toBeNull();
});

test('shows a filter-specific empty message when nothing matches', async () => {
  const user = userEvent.setup();
  render(<AuditPage />);
  const sel = await ready();
  entries = [];
  await user.selectOptions(sel, 'rules.update');
  expect(await screen.findByText('ไม่พบบันทึกที่ตรงกับตัวกรอง')).toBeInTheDocument();
});

test('every audit action code the backend writes has a Thai label', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = path.resolve(process.cwd(), '..', 'backend', 'src');
  const files = [];
  (function walk(d) {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (p.endsWith('.js')) files.push(p);
    }
  })(root);
  const codes = new Set();
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/action: '([a-z_]+(?:\.[a-z_]+)+)'/g)) codes.add(m[1]);
    for (const m of src.matchAll(/\blog\(req, '([a-z_]+(?:\.[a-z_]+)+)'/g)) codes.add(m[1]);
  }
  codes.add('devices.sensor.create');
  codes.add('incidents.request_technician');
  expect(codes.size).toBeGreaterThan(15);
  const missing = [...codes].filter((c) => !actionLabel(c));
  expect(missing).toEqual([]);
});

test('no two actions share a Thai label, so the dropdown never needs an English code to tell them apart', async () => {
  render(<AuditPage />);
  const sel = await ready();
  const names = within(sel).getAllByRole('option').map((o) => o.textContent);
  expect(new Set(names).size).toBe(names.length);
  expect(within(sel).getByRole('option', { name: 'ลบ gateway' })).toHaveAttribute('title', 'devices.gateway.delete');
  expect(within(sel).getByRole('option', { name: 'ลบ gateway (รายการเก่า)' })).toHaveAttribute('title', 'devices.gateway.retire');
  expect(names.filter((n) => /devices\.gateway/.test(n))).toEqual([]);
});

test('an invalid date range clears the table instead of showing stale rows', async () => {
  const user = userEvent.setup();
  render(<AuditPage />);
  expect(await screen.findByRole('table')).toBeInTheDocument();
  await user.type(screen.getByLabelText('ตั้งแต่วันที่'), '2026-11-05');
  await user.type(screen.getByLabelText('ถึงวันที่'), '2026-11-01');
  expect(await screen.findByText('วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น')).toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.getByText('ตัวกรองไม่ถูกต้อง')).toBeInTheDocument();
});
