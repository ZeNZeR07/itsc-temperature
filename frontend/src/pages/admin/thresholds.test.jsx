import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RulesPage from './RulesPage.jsx';
import { Toaster } from '../../components/Toast.jsx';

// admin view; the read-only staff view is covered in readOnly.test.jsx
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role: 'admin' } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let putResponse;

const RULES = [
  { rule_key: 'temp_out_of_range', enabled: 1, params: { consecutive_min: 3 }, repeat_max: 0, repeat_interval_min: 30 },
];

beforeEach(() => {
  calls.length = 0;
  putResponse = res(200, { temp_min: 20, temp_max: 27.5, coverage_min_pct: 50 });
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    const key = `${method} ${url}`;
    if (key === 'GET /api/rules') return res(200, { rules: RULES });
    if (key === 'GET /api/settings/public') return res(200, { temp_min: 18, temp_max: 26, coverage_min_pct: 50 });
    if (key === 'PUT /api/settings/thresholds') return putResponse;
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const MIN = 'อุณหภูมิต่ำสุด (°C)';
const MAX = 'อุณหภูมิสูงสุด (°C)';
const COV = 'ข้อมูลขั้นต่ำก่อนแสดง % ในเกณฑ์ (%)';
const SAVE = 'บันทึกเกณฑ์อุณหภูมิ';
const puts = () => calls.filter((c) => c.method === 'PUT' && c.url === '/api/settings/thresholds');

async function card() {
  const c = await screen.findByTestId('thresholds-card');
  await waitFor(() => expect(within(c).getByLabelText(MIN)).toHaveValue(18));
  return c;
}

test('thresholds card shows the current range from the server in editable inputs', async () => {
  render(<RulesPage />);
  const c = await card();
  expect(within(c).getByLabelText(MAX)).toHaveValue(26);
  // same pattern as the centre page: the button is always there, quiet until something is edited
  expect(within(c).getByRole('button', { name: SAVE }).className).not.toMatch(/bg-sky-600/);
  await userEvent.setup().type(within(c).getByLabelText(MAX), '1');
  expect(within(c).getByRole('button', { name: SAVE }).className).toMatch(/bg-sky-600/);
});

test('saving the thresholds PUTs numbers, toasts, and the rule summary uses the new range', async () => {
  const user = userEvent.setup();
  render(<><RulesPage /><Toaster /></>);
  const c = await card();
  const min = within(c).getByLabelText(MIN);
  await user.clear(min);
  await user.type(min, '20');
  const max = within(c).getByLabelText(MAX);
  await user.clear(max);
  await user.type(max, '27.5');
  await user.click(within(c).getByRole('button', { name: SAVE }));
  await waitFor(() => expect(puts()).toHaveLength(1));
  expect(puts()[0].body).toEqual({ temp_min: 20, temp_max: 27.5, coverage_min_pct: 50 });
  expect(await screen.findByText('บันทึกเกณฑ์อุณหภูมิแล้ว')).toBeInTheDocument();
  const rule = screen.getByText('อุณหภูมินอกเกณฑ์').closest('[data-testid="rule-card"]');
  await waitFor(() => expect(within(rule).getByTestId('rule-summary')).toHaveTextContent('ต่ำกว่า 20.0 °C หรือสูงกว่า 27.5 °C'));
});

test('thresholds are validated before sending (min < max with 1 °C gap, bounds, numbers)', async () => {
  const user = userEvent.setup();
  render(<RulesPage />);
  const c = await card();
  const min = within(c).getByLabelText(MIN);
  const max = within(c).getByLabelText(MAX);
  const save = () => within(c).getByRole('button', { name: SAVE }); // the button only exists while there are unsaved edits

  await user.clear(min);
  await user.type(min, '30'); // min above max
  await user.click(save());
  expect(await within(c).findByText('ต้องน้อยกว่าอุณหภูมิสูงสุดอย่างน้อย 1 °C')).toBeInTheDocument();

  await user.clear(min);
  await user.type(min, '18');
  await user.clear(max);
  await user.type(max, '60'); // above the sane bound
  await user.click(save());
  expect(await within(c).findByText('ต้องอยู่ระหว่าง 0 ถึง 50')).toBeInTheDocument();

  await user.clear(max); // empty
  await user.click(save());
  expect(await within(c).findByText('กรุณากรอกตัวเลข')).toBeInTheDocument();
  expect(puts()).toHaveLength(0);
});

test('the minimum data coverage field shows the saved value (default 50) and is sent on save', async () => {
  const user = userEvent.setup();
  putResponse = res(200, { temp_min: 18, temp_max: 26, coverage_min_pct: 70 });
  render(<RulesPage />);
  const c = await card();
  const cov = within(c).getByLabelText(COV);
  expect(cov).toHaveValue(50);
  await user.clear(cov);
  await user.type(cov, '70');
  await user.click(within(c).getByRole('button', { name: SAVE }));
  await waitFor(() => expect(puts()).toHaveLength(1));
  expect(puts()[0].body).toEqual({ temp_min: 18, temp_max: 26, coverage_min_pct: 70 });
  await waitFor(() => expect(within(c).getByLabelText(COV)).toHaveValue(70));
});

test('the minimum data coverage must be a number from 0 to 100', async () => {
  const user = userEvent.setup();
  render(<RulesPage />);
  const c = await card();
  const cov = within(c).getByLabelText(COV);
  await user.clear(cov);
  await user.type(cov, '101');
  await user.click(within(c).getByRole('button', { name: SAVE }));
  expect(await within(c).findByText('ต้องอยู่ระหว่าง 0 ถึง 100')).toBeInTheDocument();
  await user.clear(cov);
  await user.click(within(c).getByRole('button', { name: SAVE }));
  expect(await within(c).findByText('กรุณากรอกตัวเลข')).toBeInTheDocument();
  expect(puts()).toHaveLength(0);
});

test('a server error on saving is shown and the old range stays in the rule summary', async () => {
  const user = userEvent.setup();
  putResponse = res(400, { error: 'validation_error' });
  render(<RulesPage />);
  const c = await card();
  const min = within(c).getByLabelText(MIN);
  await user.clear(min);
  await user.type(min, '19');
  await user.click(within(c).getByRole('button', { name: SAVE }));
  expect(await within(c).findByRole('alert')).toBeInTheDocument();
  const rule = screen.getByText('อุณหภูมินอกเกณฑ์').closest('[data-testid="rule-card"]');
  expect(within(rule).getByTestId('rule-summary')).toHaveTextContent('ต่ำกว่า 18.0 °C หรือสูงกว่า 26.0 °C');
});
