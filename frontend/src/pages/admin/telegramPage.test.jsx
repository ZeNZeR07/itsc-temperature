import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TelegramPage from './TelegramPage.jsx';
import { Toaster } from '../../components/Toast.jsx';

// g7-telegram-wording parts 2-4 on the Telegram page (admin only; staff are refused by the route guard + the API).
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 1, displayName: 'Admin', role: 'admin' } }) }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const calls = [];
let overrides;
let state;

const ADDRESSES = [
  { address: '192.168.137.1', interface: 'Mobile Hotspot', virtual: false },
  { address: '10.0.0.5', interface: 'Ethernet', virtual: false },
  { address: '100.101.102.103', interface: 'Tailscale', virtual: true },
];

beforeEach(() => {
  calls.length = 0;
  overrides = {};
  state = {
    chatId: '-100123', adminChatId: null, tokenConfigured: true, pending: 3, publicBaseUrl: 'http://localhost:5173', linkBaseUrl: null,
    effectiveBaseUrl: 'http://localhost:5173', baseUrlIsLocal: true, summary: { enabled: false, time: '23:05', to: 'main', lastDay: null },
  };
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    if (key === 'GET /api/notifier/settings') return res(200, state);
    if (key === 'GET /api/gateways/install/addresses') return res(200, { addresses: ADDRESSES });
    if (key === 'PUT /api/notifier/settings') {
      const next = { ...state };
      if ('chatId' in body) next.chatId = body.chatId || null;
      if ('adminChatId' in body) next.adminChatId = body.adminChatId || null;
      if ('linkBaseUrl' in body) {
        next.linkBaseUrl = body.linkBaseUrl || null;
        next.effectiveBaseUrl = body.linkBaseUrl || state.publicBaseUrl;
        next.baseUrlIsLocal = /localhost|127\./.test(next.effectiveBaseUrl);
      }
      if ('summaryEnabled' in body) next.summary = { ...state.summary, enabled: body.summaryEnabled, time: body.summaryTime, to: body.summaryTo };
      state = next;
      return res(200, state);
    }
    if (key === 'POST /api/notifier/test') return res(200, { ok: true, link: state.effectiveBaseUrl });
    if (key === 'POST /api/notifier/summary-test') return res(200, { ok: true, sent: 1 });
    return res(200, {});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const renderPage = () => render(<><TelegramPage /><Toaster /></>);
const putBodies = () => calls.filter((c) => c.method === 'PUT').map((c) => c.body);

test('title matches the menu item; token status and queue are shown', async () => {
  renderPage();
  expect(await screen.findByRole('heading', { level: 1, name: 'Telegram' })).toBeInTheDocument();
  expect(await screen.findByText('ตั้งค่า token แล้ว')).toBeInTheDocument();
  expect(screen.getByText('ข้อความค้างในคิว: 3')).toBeInTheDocument();
});

test('part 2: two groups, each with its own Chat ID, บันทึก and test button', async () => {
  const user = userEvent.setup();
  renderPage();
  const main = await screen.findByLabelText('กลุ่มหลัก (เจ้าหน้าที่)');
  const admin = screen.getByLabelText('กลุ่มผู้ดูแลระบบ');
  expect(main).toHaveValue('-100123');
  expect(admin).toHaveValue('');
  // saving the admin group sends only that field
  await user.type(admin, '-100777');
  await user.click(screen.getByRole('button', { name: 'บันทึก กลุ่มผู้ดูแลระบบ' }));
  await waitFor(() => expect(putBodies()).toContainEqual({ adminChatId: '-100777' }));
  expect(putBodies().every((b) => !('chatId' in b))).toBe(true);
  // and the main one only its own
  await user.clear(main);
  await user.type(main, '-100999');
  await user.click(screen.getByRole('button', { name: 'บันทึก กลุ่มหลัก (เจ้าหน้าที่)' }));
  await waitFor(() => expect(putBodies()).toContainEqual({ chatId: '-100999' }));
});

test('part 2: each test button targets its own group and the result shows the link the message carries', async () => {
  const user = userEvent.setup();
  state.adminChatId = '-100777';
  state.effectiveBaseUrl = 'http://192.168.137.1:5173';
  state.baseUrlIsLocal = false;
  renderPage();
  await screen.findByText('ตั้งค่า token แล้ว');
  await user.click(screen.getByRole('button', { name: 'ส่งข้อความทดสอบไปที่กลุ่มผู้ดูแลระบบ' }));
  expect(await screen.findByText('ส่งข้อความทดสอบไปที่กลุ่มผู้ดูแลระบบสำเร็จ')).toBeInTheDocument();
  expect(calls.find((c) => c.url === '/api/notifier/test').body).toEqual({ target: 'admin' });
  expect(screen.getByTestId('test-link')).toHaveTextContent('ลิงก์ในข้อความ: http://192.168.137.1:5173/incidents/…');
  await user.click(screen.getByRole('button', { name: 'ส่งข้อความทดสอบไปที่กลุ่มหลัก (เจ้าหน้าที่)' }));
  await waitFor(() => expect(calls.filter((c) => c.url === '/api/notifier/test').at(-1).body).toEqual({ target: 'main' }));
});

test('part 2: validation text under the field; an unsaved Chat ID turns the save button primary and blocks that test button', async () => {
  const user = userEvent.setup();
  renderPage();
  const main = await screen.findByLabelText('กลุ่มหลัก (เจ้าหน้าที่)');
  const save = screen.getByRole('button', { name: 'บันทึก กลุ่มหลัก (เจ้าหน้าที่)' });
  expect(save.className).not.toMatch(/bg-sky-600/);
  await user.clear(main);
  await user.type(main, 'my group');
  expect(save.className).toMatch(/bg-sky-600/);
  expect(screen.getByRole('button', { name: 'ส่งข้อความทดสอบไปที่กลุ่มหลัก (เจ้าหน้าที่)' })).toBeDisabled();
  await user.click(save);
  expect(main).toHaveAccessibleDescription(/ต้องเป็นตัวเลข/);
  expect(calls.some((c) => c.method === 'PUT')).toBe(false);
});

test('part 2: known send errors are translated', async () => {
  const user = userEvent.setup();
  overrides['POST /api/notifier/test'] = res(200, { ok: false, error: 'chat_id_missing' });
  renderPage();
  await screen.findByText('ตั้งค่า token แล้ว');
  await user.click(screen.getByRole('button', { name: 'ส่งข้อความทดสอบไปที่กลุ่มผู้ดูแลระบบ' }));
  expect(await screen.findByText(/ส่งไม่สำเร็จ: ยังไม่ได้ตั้ง Chat ID/)).toBeInTheDocument();
});

test('part 2: the test buttons are disabled without a bot token', async () => {
  state.tokenConfigured = false;
  renderPage();
  const buttons = await screen.findAllByRole('button', { name: /^ส่งข้อความทดสอบไปที่/ });
  expect(buttons.every((b) => b.disabled)).toBe(true);
});

test('part 2: the admin group says what happens while it is not set (goes to the main group)', async () => {
  renderPage();
  expect(await screen.findByText(/ถ้ายังไม่ตั้ง ข้อความของกลุ่มนี้จะส่งไปที่กลุ่มหลักแทน/)).toBeInTheDocument();
});

test('part 4: no .env instructions; the address is chosen from the server\'s own addresses (built with the web port of this page)', async () => {
  const user = userEvent.setup();
  renderPage();
  const select = await screen.findByLabelText('ที่อยู่เว็บสำหรับลิงก์ในข้อความ');
  expect(document.body).not.toHaveTextContent('PUBLIC_BASE_URL');
  expect(document.body).not.toHaveTextContent('รีสตาร์ท');
  await waitFor(() => expect(within(select).getAllByRole('option').length).toBeGreaterThan(2));
  const port = window.location.port ? `:${window.location.port}` : '';
  const origin = (ip) => `${window.location.protocol}//${ip}${port}`;
  const labels = within(select).getAllByRole('option').map((o) => o.textContent);
  expect(labels[0]).toBe('ค่าเริ่มต้นของโปรแกรม (http://localhost:5173)');
  expect(labels).toContain(`Mobile Hotspot — ${origin('192.168.137.1')}`);
  expect(labels).toContain(`Ethernet — ${origin('10.0.0.5')}`);
  expect(labels).toContain(`Tailscale — ${origin('100.101.102.103')} (เครือข่ายเสมือน)`);
  expect(labels.at(-1)).toBe('กำหนดเอง…');
  await user.selectOptions(select, `Mobile Hotspot — ${origin('192.168.137.1')}`);
  await user.click(within(select.closest('form')).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(putBodies()).toContainEqual({ linkBaseUrl: origin('192.168.137.1') }));
});

test('part 4: a custom address is validated (http/https, no path) and saved as typed', async () => {
  const user = userEvent.setup();
  renderPage();
  const select = await screen.findByLabelText('ที่อยู่เว็บสำหรับลิงก์ในข้อความ');
  await user.selectOptions(select, 'กำหนดเอง…');
  const input = screen.getByLabelText('ที่อยู่ที่กำหนดเอง');
  const form = select.closest('form');
  for (const bad of ['itsc.example', 'ftp://x', 'http://x/path', 'javascript:alert(1)']) {
    await user.clear(input);
    await user.type(input, bad);
    await user.click(within(form).getByRole('button', { name: 'บันทึก' }));
    expect(input).toHaveAccessibleDescription(/ต้องขึ้นต้นด้วย http/);
  }
  expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  await user.clear(input);
  await user.type(input, 'https://itsc.example.ac.th');
  await user.click(within(form).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(putBodies()).toContainEqual({ linkBaseUrl: 'https://itsc.example.ac.th' }));
});

test('part 4: a saved address that is not in the list opens as "กำหนดเอง…" with its text; choosing the default clears it', async () => {
  const user = userEvent.setup();
  state.linkBaseUrl = 'https://itsc.example.ac.th';
  state.effectiveBaseUrl = 'https://itsc.example.ac.th';
  state.baseUrlIsLocal = false;
  renderPage();
  const select = await screen.findByLabelText('ที่อยู่เว็บสำหรับลิงก์ในข้อความ');
  await waitFor(() => expect(select).toHaveValue('__custom__'));
  expect(screen.getByLabelText('ที่อยู่ที่กำหนดเอง')).toHaveValue('https://itsc.example.ac.th');
  expect(screen.getByTestId('base-url')).toHaveTextContent('https://itsc.example.ac.th');
  await user.selectOptions(select, 'ค่าเริ่มต้นของโปรแกรม (http://localhost:5173)');
  await user.click(within(select.closest('form')).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(putBodies()).toContainEqual({ linkBaseUrl: '' }));
});

test('part 4: the yellow warning stays only while the effective address is localhost, and shows what the link will be', async () => {
  const user = userEvent.setup();
  renderPage();
  expect(await screen.findByTestId('local-link-warning')).toHaveTextContent('เปิดจากมือถือไม่ได้');
  expect(screen.getByTestId('base-url')).toHaveTextContent('http://localhost:5173');
  const select = screen.getByLabelText('ที่อยู่เว็บสำหรับลิงก์ในข้อความ');
  await user.selectOptions(select, 'กำหนดเอง…');
  await user.type(screen.getByLabelText('ที่อยู่ที่กำหนดเอง'), 'http://192.168.137.1:5173');
  await user.click(within(select.closest('form')).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(screen.queryByTestId('local-link-warning')).not.toBeInTheDocument());
  expect(screen.getByTestId('base-url')).toHaveTextContent('http://192.168.137.1:5173');
  expect(await screen.findByText(/ใช้กับข้อความใหม่ทันที/)).toBeInTheDocument();
});

test('part 4: a localhost test message gets its own yellow box next to the green one', async () => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByText('ตั้งค่า token แล้ว');
  await user.click(screen.getByRole('button', { name: 'ส่งข้อความทดสอบไปที่กลุ่มหลัก (เจ้าหน้าที่)' }));
  const warn = await screen.findByTestId('test-link-warning');
  expect(warn.closest('div.bg-amber-50')).not.toBeNull();
  expect(warn.closest('div.bg-green-50')).toBeNull();
});

test('part 3: the daily summary is OFF by default; the settings are saved together and the test button sends today\'s summary', async () => {
  const user = userEvent.setup();
  renderPage();
  const toggle = await screen.findByRole('checkbox', { name: 'ส่งสรุปประจำวัน' });
  expect(toggle).not.toBeChecked();
  expect(screen.getByLabelText('เวลาที่ส่ง')).toHaveValue('23:05');
  expect(screen.getByLabelText('ส่งไปที่')).toHaveValue('main');
  await user.click(toggle);
  await user.selectOptions(screen.getByLabelText('เวลาที่ส่ง'), '22:30');
  await user.selectOptions(screen.getByLabelText('ส่งไปที่'), 'ทั้งสองกลุ่ม');
  expect(screen.getByRole('button', { name: 'ส่งสรุปของวันนี้ตอนนี้ (ทดสอบ)' })).toBeDisabled(); // unsaved: the test would use the old values
  // the note says what is true (the button is disabled): save first — it does not claim the test would use the old values
  expect(screen.getByText('ยังไม่ได้บันทึก — กดบันทึกก่อนจึงจะส่งทดสอบได้')).toBeInTheDocument();
  await user.click(within(toggle.closest('form')).getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(putBodies()).toContainEqual({ summaryEnabled: true, summaryTime: '22:30', summaryTo: 'both' }));
  await user.click(await screen.findByRole('button', { name: 'ส่งสรุปของวันนี้ตอนนี้ (ทดสอบ)' }));
  expect(await screen.findByText('ส่งสรุปของวันนี้แล้ว (ทดสอบ)')).toBeInTheDocument();
  expect(calls.some((c) => c.url === '/api/notifier/summary-test' && c.method === 'POST')).toBe(true);
});

test('part 3: summary routed to the admin group while no admin group is set says it goes to the main group', async () => {
  const user = userEvent.setup();
  renderPage();
  await user.selectOptions(await screen.findByLabelText('ส่งไปที่'), 'กลุ่มผู้ดูแลระบบ');
  expect(screen.getByText('ยังไม่ได้ตั้งกลุ่มผู้ดูแลระบบ — สรุปจะส่งไปที่กลุ่มหลักแทน')).toBeInTheDocument();
});

test('part 3: a failed summary test shows the Thai reason', async () => {
  const user = userEvent.setup();
  overrides['POST /api/notifier/summary-test'] = res(200, { ok: false, error: 'chat_id_missing', sent: 0 });
  renderPage();
  await user.click(await screen.findByRole('button', { name: 'ส่งสรุปของวันนี้ตอนนี้ (ทดสอบ)' }));
  expect(await screen.findByText(/ส่งไม่สำเร็จ: ยังไม่ได้ตั้ง Chat ID/)).toBeInTheDocument();
});
