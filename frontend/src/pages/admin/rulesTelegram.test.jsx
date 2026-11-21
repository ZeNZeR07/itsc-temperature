import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RulesPage from './RulesPage.jsx';
import TelegramPage from './TelegramPage.jsx';
import { Toaster } from '../../components/Toast.jsx';

// these pages are the admin view; read-only staff behaviour is covered in readOnly.test.jsx
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role: 'admin' } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let overrides;

const RULES = [
  { rule_key: 'temp_out_of_range', enabled: 1, params: { consecutive_min: 3 }, repeat_max: 0, repeat_interval_min: 30 },
  { rule_key: 'low_battery', enabled: 0, params: { below_pct: 20, clear_pct: 25 }, repeat_max: 2, repeat_interval_min: 60 },
  { rule_key: 'sensor_offline', enabled: 1, params: { after_s: 180 }, repeat_max: 0, repeat_interval_min: 30 },
];

beforeEach(() => {
  calls.length = 0;
  overrides = {};
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    if (key === 'GET /api/rules') return res(200, { rules: RULES });
    if (key === 'GET /api/settings/public') return res(200, { temp_min: 18, temp_max: 26 });
    if (key === 'GET /api/notifier/settings') return res(200, { chatId: '-100123', tokenConfigured: true, pending: 3 });
    if (key === 'PUT /api/notifier/settings') return res(200, { chatId: '-100999', tokenConfigured: true, pending: 3 });
    if (key === 'POST /api/notifier/test') return res(200, { ok: true });
    return res(200, { rule: RULES[0] });
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('RulesPage renders one card per rule with Thai titles', async () => {
  render(<RulesPage />);
  expect(await screen.findByText('อุณหภูมินอกเกณฑ์')).toBeInTheDocument();
  expect(screen.getByText('แบตเตอรี่เซนเซอร์ต่ำ')).toBeInTheDocument();
});

test('toggling a rule sends PATCH enabled', async () => {
  const user = userEvent.setup();
  render(<RulesPage />);
  const card = (await screen.findByText('แบตเตอรี่เซนเซอร์ต่ำ')).closest('[data-testid="rule-card"]');
  await user.click(within(card).getByRole('checkbox', { name: 'เปิดใช้กฎ' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/api/rules/low_battery', body: { enabled: true } });
});

test('saving a card sends params and repeat settings as numbers', async () => {
  const user = userEvent.setup();
  render(<RulesPage />);
  const card = (await screen.findByText('อุณหภูมินอกเกณฑ์')).closest('[data-testid="rule-card"]');
  const p = within(card).getByLabelText('จำนวนนาทีติดต่อกัน');
  await user.clear(p);
  await user.type(p, '5');
  const r = within(card).getByLabelText('จำนวนครั้งที่แจ้งซ้ำ');
  await user.clear(r);
  await user.type(r, '2');
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH').body).toEqual({
    params: { consecutive_min: 5 }, repeat_max: 2, repeat_interval_min: 30,
  });
});

test('a 400 from PATCH is shown in the card', async () => {
  const user = userEvent.setup();
  overrides['PATCH /api/rules/temp_out_of_range'] = res(400, { error: 'validation_error' });
  render(<RulesPage />);
  const card = (await screen.findByText('อุณหภูมินอกเกณฑ์')).closest('[data-testid="rule-card"]');
  await user.type(within(card).getByLabelText('จำนวนนาทีติดต่อกัน'), '0');
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  expect(await within(card).findByText('ข้อมูลที่กรอกไม่ถูกต้อง')).toBeInTheDocument();
});

const cardOf = async (title) => (await screen.findByText(title)).closest('[data-testid="rule-card"]');

test('RulesPage explains each rule in plain Thai with the live values and thresholds', async () => {
  const user = userEvent.setup();
  render(<RulesPage />);
  const card = await cardOf('อุณหภูมินอกเกณฑ์');
  const summary = within(card).getByTestId('rule-summary');
  await waitFor(() => expect(summary).toHaveTextContent('แจ้งเมื่ออุณหภูมิเฉลี่ยรายนาทีต่ำกว่า 18.0 °C หรือสูงกว่า 26.0 °C ติดต่อกัน 3 นาที'));
  expect(summary).toHaveTextContent('แจ้ง Telegram ครั้งเดียว');
  const p = within(card).getByLabelText('จำนวนนาทีติดต่อกัน');
  await user.clear(p);
  await user.type(p, '5');
  expect(summary).toHaveTextContent('ติดต่อกัน 5 นาที');
});

test('RulesPage shows units next to fields (seconds converted to minutes)', async () => {
  render(<RulesPage />);
  const card = await cardOf('เซนเซอร์หยุดส่งข้อมูล');
  expect(within(card).getByLabelText('ไม่มีข้อมูลเกิน (วินาที)')).toHaveAccessibleDescription(/= 3 นาที/);
  expect(within(card).getByLabelText('จำนวนครั้งที่แจ้งซ้ำ')).toHaveAccessibleDescription(/0 = แจ้งครั้งเดียว/);
});

test('RulesPage validates before saving and shows the error under the field', async () => {
  const user = userEvent.setup();
  render(<RulesPage />);
  const card = await cardOf('แบตเตอรี่เซนเซอร์ต่ำ');
  const clear = within(card).getByLabelText('กลับสู่ปกติเมื่อแบตตั้งแต่ (%)');
  await user.clear(clear);
  await user.type(clear, '10');
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  expect(clear).toHaveAccessibleDescription(/ต้องไม่น้อยกว่า/);
  const below = within(card).getByLabelText('แบตเตอรี่ต่ำกว่า (%)');
  await user.clear(below);
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  expect(below).toHaveAccessibleDescription(/กรุณากรอกตัวเลข/);
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
});

test('RulesPage marks unsaved changes and toasts when a rule is switched', async () => {
  const user = userEvent.setup();
  render(<><RulesPage /><Toaster /></>);
  const card = await cardOf('อุณหภูมินอกเกณฑ์');
  expect(within(card).queryByText('มีการแก้ไขที่ยังไม่บันทึก')).not.toBeInTheDocument();
  await user.type(within(card).getByLabelText('จำนวนนาทีติดต่อกัน'), '0');
  expect(within(card).getByText('มีการแก้ไขที่ยังไม่บันทึก')).toBeInTheDocument();
  await user.click(within(card).getByRole('checkbox', { name: 'เปิดใช้กฎ' }));
  expect(await screen.findByRole('status')).toHaveTextContent('ปิดกฎ “อุณหภูมินอกเกณฑ์” แล้ว');
});

test('TelegramPage title matches the menu item', async () => {
  render(<TelegramPage />);
  expect(await screen.findByRole('heading', { level: 1, name: 'Telegram' })).toBeInTheDocument();
});

test('TelegramPage shows token status, pending count and saves chat id', async () => {
  const user = userEvent.setup();
  render(<TelegramPage />);
  expect(await screen.findByText('ตั้งค่า token แล้ว')).toBeInTheDocument();
  expect(screen.getByText('ข้อความค้างในคิว: 3')).toBeInTheDocument();
  const input = screen.getByLabelText('Chat ID');
  expect(input).toHaveValue('-100123');
  await user.clear(input);
  await user.type(input, '-100999');
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PUT').body).toEqual({ chatId: '-100999' });
});

test('g5 final: TelegramPage save button follows the app-wide pattern (secondary until the Chat ID is edited, then primary)', async () => {
  const user = userEvent.setup();
  render(<TelegramPage />);
  const input = await screen.findByLabelText('Chat ID');
  await waitFor(() => expect(input).toHaveValue('-100123'));
  expect(screen.getByRole('button', { name: 'บันทึก' }).className).not.toMatch(/bg-sky-600/);
  await user.type(input, '9');
  expect(screen.getByRole('button', { name: 'บันทึก' }).className).toMatch(/bg-sky-600/);
});

test('TelegramPage validates the chat id in Thai under the field and explains where to find it', async () => {
  const user = userEvent.setup();
  render(<TelegramPage />);
  const input = await screen.findByLabelText('Chat ID');
  expect(input).toHaveAccessibleDescription(/@userinfobot|getUpdates/);
  await user.clear(input);
  await user.type(input, 'my group');
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  expect(input).toHaveAccessibleDescription(/ต้องเป็นตัวเลข/);
  expect(calls.some((c) => c.method === 'PUT')).toBe(false);
});

test('TelegramPage translates known test-send errors to Thai', async () => {
  const user = userEvent.setup();
  overrides['POST /api/notifier/test'] = res(200, { ok: false, error: 'chat_id_missing' });
  render(<TelegramPage />);
  await screen.findByText('ตั้งค่า token แล้ว');
  await user.click(screen.getByRole('button', { name: 'ส่งข้อความทดสอบ' }));
  expect(await screen.findByText(/ส่งไม่สำเร็จ: ยังไม่ได้ตั้ง Chat ID/)).toBeInTheDocument();
});

test('TelegramPage disables the test button when the bot token is missing', async () => {
  overrides['GET /api/notifier/settings'] = res(200, { chatId: '', tokenConfigured: false, pending: 0 });
  render(<TelegramPage />);
  expect(await screen.findByRole('button', { name: 'ส่งข้อความทดสอบ' })).toBeDisabled();
});

test('test message success and failure are both reported', async () => {
  const user = userEvent.setup();
  render(<TelegramPage />);
  await screen.findByText('ตั้งค่า token แล้ว');
  await user.click(screen.getByRole('button', { name: 'ส่งข้อความทดสอบ' }));
  expect(await screen.findByText('ส่งข้อความทดสอบสำเร็จ')).toBeInTheDocument();
  overrides['POST /api/notifier/test'] = res(200, { ok: false, error: 'no_chat_id' });
  await user.click(screen.getByRole('button', { name: 'ส่งข้อความทดสอบ' }));
  expect(await screen.findByText(/ส่งไม่สำเร็จ: no_chat_id/)).toBeInTheDocument();
});

test('RulesPage describes min_confidence in plain Thai (distance to a sensor), without percent jargon', async () => {
  overrides['GET /api/rules'] = res(200, { rules: [
    { rule_key: 'ac_zone_hotter', enabled: 1, params: { delta_c: 1.5, duration_min: 30, clear_delta_c: 1, clear_min: 10, min_confidence: 0.3 }, repeat_max: 0, repeat_interval_min: 30 },
  ] });
  render(<RulesPage />);
  const card = await cardOf('โซนแอร์ร้อนกว่าโซนอื่น');
  const field = within(card).getByLabelText('ความใกล้เซนเซอร์ขั้นต่ำ (0–1)');
  expect(field).toHaveAccessibleDescription(/ใช้กฎนี้เฉพาะแอร์ที่อยู่ใกล้เซนเซอร์พอ/);
  expect(field).toHaveAccessibleDescription(/ห่างจากแอร์ไม่เกิน 4\.2 ม\./);
  expect(card.textContent).not.toMatch(/ความมั่นใจ|30%/);
});

test('RulesPage explains the shared values once (details block) and keeps only short unit hints under the fields', async () => {
  render(<RulesPage />);
  const card = await cardOf('เซนเซอร์หยุดส่งข้อมูล');
  expect(screen.getByText('อธิบายค่าที่ตั้งได้ (อ่านครั้งเดียว ใช้กับทุกกฎ)')).toBeInTheDocument();
  // the long explanation is for screen readers (sr-only) in the card, not a visible paragraph per field
  const repeatHelp = within(card).getByText('0 = แจ้งครั้งเดียว (สูงสุด 10 ครั้ง)');
  expect(repeatHelp).toHaveClass('sr-only');
  const lowBattery = await cardOf('แบตเตอรี่เซนเซอร์ต่ำ'); // repeats 2 times → the interval field is there
  expect(within(lowBattery).getByLabelText('ระยะห่างการแจ้งซ้ำ (นาที)')).toHaveAccessibleDescription(/ระยะห่าง 5–1440 นาที/);
});

// ---- g4 part 2.1: repeat count 0 = no interval field ----
test('g4 repeat count 0 hides the interval field and says "ไม่ส่งซ้ำ"; raising it brings the field back; saving keeps the stored interval', async () => {
  const user = userEvent.setup();
  render(<RulesPage />);
  const card = await cardOf('อุณหภูมินอกเกณฑ์'); // repeat_max 0, interval 30
  expect(within(card).queryByLabelText('ระยะห่างการแจ้งซ้ำ (นาที)')).not.toBeInTheDocument();
  expect(within(card).getByText('ไม่ส่งซ้ำ')).toBeInTheDocument();
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH').body).toMatchObject({ repeat_max: 0, repeat_interval_min: 30 });
  const count = within(card).getByLabelText('จำนวนครั้งที่แจ้งซ้ำ');
  await user.clear(count);
  await user.type(count, '2');
  expect(within(card).getByLabelText('ระยะห่างการแจ้งซ้ำ (นาที)')).toHaveValue(30);
  expect(within(card).queryByText('ไม่ส่งซ้ำ')).not.toBeInTheDocument();
});

test('g4 rule fields use plain Thai (no baseline / flap wording)', async () => {
  overrides['GET /api/rules'] = res(200, { rules: [
    { rule_key: 'ac_baseline_dev', enabled: 1, params: { delta_c: 2, duration_min: 30, baseline_days: 7, window_min: 15, min_days: 3 }, repeat_max: 0, repeat_interval_min: 30 },
    GATEWAY_RULE,
  ] });
  render(<RulesPage />);
  await screen.findByText('Gateway ออฟไลน์');
  expect(document.body.textContent).not.toMatch(/baseline|flap|grace|after_s/i);
});

// ---- t21-flap-protection ----
const GATEWAY_RULE = { rule_key: 'gateway_offline', enabled: 1, params: { after_s: 180, grace_s: 120, reopen_within_min: 10, notify_window_min: 10 }, repeat_max: 0, repeat_interval_min: 30 };

test('t21 the gateway rule has grace / re-open / Telegram-window fields, validated (0 allowed, negatives and decimals not) and saved as numbers', async () => {
  const user = userEvent.setup();
  overrides['GET /api/rules'] = res(200, { rules: [GATEWAY_RULE] });
  render(<RulesPage />);
  const card = await cardOf('Gateway ออฟไลน์');
  expect(within(card).getByTestId('rule-summary')).toHaveTextContent('ออฟไลน์ต่อเนื่องอีก 2 นาที (กลับมาก่อนก็ไม่แจ้ง) — รวมประมาณ 5 นาที ก่อนแจ้ง · หลุดซ้ำใน 10 นาที = เหตุการณ์เดิม · ส่ง Telegram ไม่เกิน 1 ครั้งต่อ 10 นาที');
  const grace = within(card).getByLabelText('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)');
  expect(grace).toHaveValue(120);
  await user.clear(grace);
  await user.type(grace, '-5');
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  expect(await within(card).findByText('ต้องไม่ติดลบ')).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'PATCH')).toBeUndefined();
  await user.clear(grace);
  await user.type(grace, '0');
  const win = within(card).getByLabelText('ส่ง Telegram ไม่ถี่กว่าทุก (นาที)');
  await user.clear(win);
  await user.type(win, '15');
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH').body.params).toEqual({ after_s: 180, grace_s: 0, reopen_within_min: 10, notify_window_min: 15 });
});

test('t21 rule summary keeps seconds (150 s = 2 นาที 30 วินาที) and shows "-" instead of an invalid value', async () => {
  const user = userEvent.setup();
  overrides['GET /api/rules'] = res(200, { rules: [GATEWAY_RULE] });
  render(<RulesPage />);
  const card = await cardOf('Gateway ออฟไลน์');
  const grace = within(card).getByLabelText('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)');
  await user.clear(grace);
  await user.type(grace, '150');
  expect(within(card).getByTestId('rule-summary')).toHaveTextContent('ออฟไลน์ต่อเนื่องอีก 2 นาที 30 วินาที');
  expect(card.textContent).toContain('(= 2 นาที 30 วินาที)');
  await user.clear(grace);
  await user.type(grace, '-5');
  // review fix: a typed-in invalid value never leaks into the sentence ("เกิน - แล้ว…"): it keeps describing the saved value
  const summary = within(card).getByTestId('rule-summary');
  expect(summary).toHaveTextContent('ออฟไลน์ต่อเนื่องอีก 2 นาที (กลับมาก่อนก็ไม่แจ้ง)');
  expect(summary.textContent).not.toMatch(/ - |-5/);
  await user.clear(within(card).getByLabelText('ไม่มีข้อมูลเกิน (วินาที)'));
  expect(summary.textContent).not.toMatch(/ - /);
  expect(summary).toHaveTextContent('ไม่ส่งข้อมูลเกิน 3 นาที');
  expect(card.textContent).not.toMatch(/-5 วินาที|\(= -/);
});

test('review fix: the "ขั้นสูง ▸" summary hides the browser marker so only one arrow shows', async () => {
  overrides['GET /api/rules'] = res(200, { rules: [GATEWAY_RULE] });
  render(<RulesPage />);
  const card = await cardOf('Gateway ออฟไลน์');
  const sum = within(card).getByTestId('rule-advanced').querySelector('summary');
  expect(sum.className).toMatch(/list-none/);
  expect(sum.className).toMatch(/webkit-details-marker/);
  expect(sum.textContent.match(/[▶▸▾]/g)).toHaveLength(1);
});

test('review fix: every rule card keeps its save button in place — secondary when nothing changed, primary once edited', async () => {
  const user = userEvent.setup();
  render(<RulesPage />);
  const card = await cardOf('อุณหภูมินอกเกณฑ์');
  expect(within(card).getByRole('button', { name: 'บันทึก' }).className).not.toMatch(/bg-sky-600/);
  await user.type(within(card).getByLabelText('จำนวนนาทีติดต่อกัน'), '0');
  expect(within(card).getByRole('button', { name: 'บันทึก' }).className).toMatch(/bg-sky-600/);
  expect(within(card).getByText('มีการแก้ไขที่ยังไม่บันทึก')).toBeInTheDocument();
});

test('g4: sensor_offline has an editable "ยังไม่เคยส่งข้อมูลได้นาน (นาที)" grace that is saved as never_grace_min and described in the summary', async () => {
  const user = userEvent.setup();
  RULES[2] = { ...RULES[2], params: { after_s: 180, reopen_within_min: 10, notify_window_min: 10, never_grace_min: 60 } };
  render(<RulesPage />);
  const card = await cardOf('เซนเซอร์หยุดส่งข้อมูล');
  const field = within(card).getByLabelText('รอเซนเซอร์ใหม่ (นาที)');
  expect(field).toHaveValue(60);
  expect(field).toHaveAccessibleDescription(/นับตั้งแต่เพิ่มเข้าระบบ/);
  expect(within(card).getByTestId('rule-summary')).toHaveTextContent('เซนเซอร์ที่ยังไม่เคยส่งข้อมูลรอ 60 นาทีหลังเพิ่ม');
  await user.clear(field);
  await user.type(field, '90');
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body.params).toMatchObject({ after_s: 180, never_grace_min: 90 }));
  RULES[2] = { rule_key: 'sensor_offline', enabled: 1, params: { after_s: 180 }, repeat_max: 0, repeat_interval_min: 30 };
});

test('g4: never_grace_min must be a whole number 0–1440', async () => {
  const user = userEvent.setup();
  RULES[2] = { ...RULES[2], params: { after_s: 180, never_grace_min: 60 } };
  render(<RulesPage />);
  const card = await cardOf('เซนเซอร์หยุดส่งข้อมูล');
  const field = within(card).getByLabelText('รอเซนเซอร์ใหม่ (นาที)');
  await user.clear(field);
  await user.type(field, '2000');
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  expect(field).toHaveAccessibleDescription(/ไม่เกิน 1440/);
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  RULES[2] = { rule_key: 'sensor_offline', enabled: 1, params: { after_s: 180 }, repeat_max: 0, repeat_interval_min: 30 };
});

// ---- g5 P21 ----
test('g5 P21: one save button per card (same place as on the centre page); only the edited card has the primary one (result = toast)', async () => {
  const user = userEvent.setup();
  render(<><RulesPage /><Toaster /></>);
  const card = await cardOf('อุณหภูมินอกเกณฑ์');
  const primary = () => screen.getAllByRole('button', { name: /^บันทึก/ }).filter((b) => /bg-sky-600/.test(b.className));
  expect(within(card).getAllByRole('button', { name: /^บันทึก/ })).toHaveLength(1);
  expect(primary()).toHaveLength(0);
  await user.type(within(card).getByLabelText('จำนวนนาทีติดต่อกัน'), '0');
  expect(primary()).toHaveLength(1);
  expect(within(card).getByRole('button', { name: 'บันทึก' })).toBe(primary()[0]);
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  expect(await screen.findByText('บันทึกกฎ “อุณหภูมินอกเกณฑ์” แล้ว')).toBeInTheDocument();
  // saved: the button turns quiet again (same place) and no second "บันทึกแล้ว" message sits next to it
  await waitFor(() => expect(primary()).toHaveLength(0));
  expect(within(card).queryByText('บันทึกแล้ว')).not.toBeInTheDocument();
});

test('g5 P21: the gateway rule keeps after_s in front and folds the timing extras under "ขั้นสูง ▸" (closed until asked or an error)', async () => {
  const user = userEvent.setup();
  overrides['GET /api/rules'] = res(200, { rules: [GATEWAY_RULE] });
  render(<RulesPage />);
  const card = await cardOf('Gateway ออฟไลน์');
  const adv = within(card).getByTestId('rule-advanced');
  expect(adv).not.toHaveAttribute('open');
  expect(within(adv).getByLabelText('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)')).toBeInTheDocument();
  expect(within(adv).getByLabelText('หลุดซ้ำภายใน (นาที)')).toBeInTheDocument();
  expect(within(adv).getByLabelText('ส่ง Telegram ไม่ถี่กว่าทุก (นาที)')).toBeInTheDocument();
  // the main threshold and the repeat settings stay outside
  expect(adv.contains(within(card).getByLabelText('ไม่มีข้อมูลเกิน (วินาที)'))).toBe(false);
  expect(adv.contains(within(card).getByLabelText('จำนวนครั้งที่แจ้งซ้ำ'))).toBe(false);
  // an invalid advanced value opens the section so the error is never hidden
  const grace = within(card).getByLabelText('ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)');
  await user.clear(grace);
  await user.type(grace, '-5');
  await user.click(within(card).getByRole('button', { name: 'บันทึก' }));
  expect(adv).toHaveAttribute('open');
});

test('g5 P21: the two gateway timers are explained in ONE line of the summary (silent → counted offline, then stays offline → notified)', async () => {
  overrides['GET /api/rules'] = res(200, { rules: [GATEWAY_RULE] });
  render(<RulesPage />);
  const card = await cardOf('Gateway ออฟไลน์');
  const summary = within(card).getByTestId('rule-summary');
  expect(summary).toHaveTextContent('แจ้งเมื่อ gateway ไม่ส่งข้อมูลเกิน 3 นาที แล้วยังออฟไลน์ต่อเนื่องอีก 2 นาที (กลับมาก่อนก็ไม่แจ้ง) — รวมประมาณ 5 นาที ก่อนแจ้ง');
});

test('g1 part 2: Telegram page shows the base URL of the links and a warning while it is localhost', async () => {
  overrides['GET /api/notifier/settings'] = res(200, { chatId: '-100123', tokenConfigured: true, pending: 0, publicBaseUrl: 'http://localhost:5173', baseUrlIsLocal: true });
  const user = userEvent.setup();
  render(<><TelegramPage /><Toaster /></>);
  expect(await screen.findByTestId('base-url')).toHaveTextContent('http://localhost:5173');
  expect(screen.getByTestId('local-link-warning')).toHaveTextContent('เปิดจากมือถือไม่ได้');
  expect(screen.getByTestId('local-link-fix')).toHaveTextContent('PUBLIC_BASE_URL');
  // the steps are on the page itself (the file name alone cannot be opened from the browser) and say where the file is
  expect(screen.getByTestId('local-link-fix')).toHaveTextContent('บนเครื่อง server');
  expect(screen.getByTestId('local-link-fix')).toHaveTextContent('http://<IP ของเครื่อง server>:5173');
  await user.click(screen.getByRole('button', { name: 'ส่งข้อความทดสอบ' }));
  const warn = await screen.findByTestId('test-link-warning');
  // its own yellow box, not a line inside the green success box
  expect(warn.closest('div.bg-amber-50')).not.toBeNull();
  expect(warn.closest('div.bg-green-50')).toBeNull();
  expect(screen.getByRole('status').closest('div.bg-green-50')).not.toContainElement(warn);
});

test('g1 part 2: no warning once PUBLIC_BASE_URL is an address a phone can reach', async () => {
  overrides['GET /api/notifier/settings'] = res(200, { chatId: '-100123', tokenConfigured: true, pending: 0, publicBaseUrl: 'http://192.168.137.1:5173', baseUrlIsLocal: false });
  const user = userEvent.setup();
  render(<><TelegramPage /><Toaster /></>);
  expect(await screen.findByTestId('base-url')).toHaveTextContent('http://192.168.137.1:5173');
  expect(screen.queryByTestId('local-link-warning')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'ส่งข้อความทดสอบ' }));
  expect(await screen.findByText('ส่งข้อความทดสอบสำเร็จ')).toBeInTheDocument();
  expect(screen.queryByTestId('test-link-warning')).not.toBeInTheDocument();
});
