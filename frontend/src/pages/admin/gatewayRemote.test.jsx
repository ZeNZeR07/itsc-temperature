import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GatewayDetailPage from './GatewayDetailPage.jsx';

vi.mock('../../hooks/useSocket.js', () => ({ useSocket: () => {}, useSocketStatus: () => ({ connected: true }), useFallbackPolling: () => {} }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const STATUS = { version: '16.0.0(tasmota32-bluetooth)', ip: '10.9.8.7', hostname: 'esp', ssid: 'ITSC-IoT', rssiPct: 80, signalDbm: -60, uptimeS: 90_000, telePeriod: 60, at: Date.now() };

let calls;
let remote;
let refreshResult; // a status body, or { error, status }
let postResult;

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    if (url === '/api/system/status') {
      return res(200, {
        mqtt: { connected: true }, gateways: [{ id: 1, topic: 'esp32_lab1', name: 'ห้องแล็บ 1', online: true, last_seen: Date.now(), sensorsHeard: 2, mqtt: { hasPassword: true, setAt: Date.now() } }],
        db: {}, storage: {}, notifier: {}, backup: {}, snapshots: {}, uptimeS: 1, version: 'x',
      });
    }
    if (url === '/api/gateways/1/remote') return res(200, remote);
    if (url === '/api/gateways/1/remote/refresh') return refreshResult.error ? res(refreshResult.status, { error: refreshResult.error }) : res(200, { status: refreshResult });
    if (method === 'POST' || method === 'DELETE' || method === 'PATCH') return postResult ? res(postResult.status, { error: postResult.error }) : res(200, { ok: true, telePeriod: body?.seconds, previousSsid: 'ITSC-IoT', keptOld: true });
    return res(404, { error: 'not_found' });
  }));
}

const renderPage = () => render(
  <MemoryRouter initialEntries={['/admin/gateways/1']}>
    <Routes><Route path="/admin/gateways/:id" element={<GatewayDetailPage />} /></Routes>
  </MemoryRouter>,
);
const posts = () => calls.filter((c) => c.method !== 'GET');

beforeEach(() => {
  calls = [];
  postResult = null;
  refreshResult = STATUS;
  remote = { available: true, status: null, mqttPendingAt: null, firmware: { version: '16.0.0', factoryReady: true, otaReady: true }, otaUrl: 'http://srv/api/firmware/tasmota32-bluetooth.bin' };
  stubFetch();
});
afterEach(() => vi.unstubAllGlobals());

test('shows what the system knows, and asks the gateway for the rest when "รีเฟรชสถานะ" is pressed', async () => {
  const user = userEvent.setup();
  renderPage();
  const card = await screen.findByTestId('gateway-status');
  expect(card).toHaveTextContent('ออนไลน์');
  expect(card).toHaveTextContent('2 ตัว');
  expect(card).toHaveTextContent('กด “รีเฟรชสถานะ”');
  await user.click(within(card).getByRole('button', { name: 'รีเฟรชสถานะ' }));
  await waitFor(() => expect(card).toHaveTextContent('10.9.8.7'));
  expect(card).toHaveTextContent('Tasmota 16.0.0');
  expect(card).not.toHaveTextContent('tasmota32-bluetooth');
  expect(card).toHaveTextContent('ตรงกับรุ่นของระบบ');
  expect(card).toHaveTextContent('ITSC-IoT · -60 dBm · 80%');
  expect(card).toHaveTextContent('1 วัน 1 ชม.');
  expect(calls.some((c) => c.url === '/api/gateways/1/remote/refresh' && c.method === 'POST')).toBe(true);
});

test('no answer from the gateway -> a timeout message, nothing else breaks', async () => {
  refreshResult = { error: 'no_reply', status: 504 };
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('button', { name: 'รีเฟรชสถานะ' }));
  expect(await screen.findByTestId('status-error')).toHaveTextContent('gateway ไม่ตอบ');
  expect(screen.getByRole('button', { name: 'รีเฟรชสถานะ' })).toBeEnabled();
});

test('an old firmware is flagged "ควรอัปเดต"', async () => {
  refreshResult = { ...STATUS, version: '14.2.0(tasmota32-bluetooth)' };
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('button', { name: 'รีเฟรชสถานะ' }));
  expect(await screen.findByText('ควรอัปเดต')).toBeInTheDocument();
});

test('รอบส่งค่า: only whole seconds 10..3600 are sent', async () => {
  remote.status = STATUS;
  const user = userEvent.setup();
  renderPage();
  const row = (await screen.findByText('รอบส่งค่า')).closest('li');
  expect(row).toHaveTextContent('ทุก 60 วินาที');
  await user.click(within(row).getByRole('button', { name: 'เปลี่ยน' }));
  const input = screen.getByLabelText('รอบส่งค่า (วินาที)');
  await user.clear(input);
  await user.type(input, '5');
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('10–3600');
  expect(posts()).toHaveLength(0);
  await user.clear(input);
  await user.type(input, '120');
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(posts()).toEqual([{ url: '/api/gateways/1/remote/tele-period', method: 'POST', body: { seconds: 120 } }]));
});

test('เปลี่ยนชื่อ goes to the existing rename endpoint', async () => {
  const user = userEvent.setup();
  renderPage();
  const row = (await screen.findByText('ชื่อ')).closest('li');
  await user.click(within(row).getByRole('button', { name: 'ตั้งชื่อ' })); // same action, same name as on the Gateway list
  const input = screen.getByLabelText('ชื่อ gateway');
  await user.clear(input);
  await user.type(input, 'ห้องแล็บ 2');
  await user.click(screen.getByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(posts()).toEqual([{ url: '/api/gateways/1', method: 'PATCH', body: { name: 'ห้องแล็บ 2' } }]));
});

test('รีสตาร์ท and อัปเดตเฟิร์มแวร์ ask for confirmation first; cancel sends nothing', async () => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByTestId('gateway-settings');
  await user.click(screen.getByRole('button', { name: 'รีสตาร์ท' }));
  let dlg = screen.getByRole('dialog');
  expect(dlg).toHaveTextContent('รีสตาร์ท “ห้องแล็บ 1”?');
  await user.click(within(dlg).getByRole('button', { name: 'ยกเลิก' }));
  expect(posts()).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'รีสตาร์ท' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'รีสตาร์ท' }));
  await waitFor(() => expect(posts()).toEqual([{ url: '/api/gateways/1/remote/restart', method: 'POST', body: {} }]));
  await user.click(screen.getByRole('button', { name: 'อัปเดต' }));
  dlg = screen.getByRole('dialog');
  expect(dlg).toHaveTextContent('Tasmota 16.0.0');
  expect(dlg).toHaveTextContent('http://srv/api/firmware/tasmota32-bluetooth.bin');
  await user.click(within(dlg).getByRole('button', { name: 'อัปเดตเฟิร์มแวร์' }));
  await waitFor(() => expect(posts().at(-1).url).toBe('/api/gateways/1/remote/upgrade'));
});

test('เปลี่ยน Wi-Fi: strong warning, old network kept as fallback by default (needs the old password), "no way back" is a separate tick', async () => {
  remote.status = STATUS;
  const user = userEvent.setup();
  renderPage();
  const row = (await screen.findByText('Wi-Fi', { selector: 'p' })).closest('li');
  await user.click(within(row).getByRole('button', { name: 'เปลี่ยน' }));
  const dlg = screen.getByRole('dialog');
  expect(dlg).toHaveTextContent('เสี่ยง');
  expect(dlg).toHaveTextContent('เก็บ Wi-Fi เดิม (“ITSC-IoT”) ไว้เป็น Wi-Fi สำรอง');
  await user.type(within(dlg).getByLabelText('ชื่อ Wi-Fi ใหม่ (SSID)'), 'NewNet');
  await user.type(within(dlg).getByLabelText('รหัสผ่าน Wi-Fi ใหม่'), 'new-pass-1234');
  await user.click(within(dlg).getByRole('button', { name: 'เปลี่ยน Wi-Fi' }));
  expect(await within(dlg).findByText(/อย่างน้อย 8 ตัวอักษร/)).toBeInTheDocument(); // the old password is missing
  expect(posts()).toHaveLength(0);
  await user.type(within(dlg).getByLabelText(/รหัสผ่านของ Wi-Fi เดิม/), 'old-pass-1234');
  await user.click(within(dlg).getByRole('button', { name: 'เปลี่ยน Wi-Fi' }));
  await waitFor(() => expect(posts()).toEqual([{
    url: '/api/gateways/1/remote/wifi', method: 'POST', body: { ssid: 'NewNet', password: 'new-pass-1234', keepOld: { password: 'old-pass-1234' } },
  }]));
});

test('เปลี่ยน Wi-Fi without a fallback sends keepOld: null only after the tick', async () => {
  const user = userEvent.setup();
  renderPage();
  const row = (await screen.findByText('Wi-Fi', { selector: 'p' })).closest('li');
  await user.click(within(row).getByRole('button', { name: 'เปลี่ยน' }));
  const dlg = screen.getByRole('dialog');
  await user.type(within(dlg).getByLabelText('ชื่อ Wi-Fi ใหม่ (SSID)'), 'NewNet');
  await user.type(within(dlg).getByLabelText('รหัสผ่าน Wi-Fi ใหม่'), 'new-pass-1234');
  await user.click(within(dlg).getByRole('checkbox'));
  await user.click(within(dlg).getByRole('button', { name: 'เปลี่ยน Wi-Fi' }));
  await waitFor(() => expect(posts()[0].body).toEqual({ ssid: 'NewNet', password: 'new-pass-1234', keepOld: null }));
});

test('เปลี่ยนรหัส MQTT explains the staged switch; while it is pending the page says so and offers to cancel', async () => {
  const user = userEvent.setup();
  renderPage();
  const row = (await screen.findByText('รหัสผ่าน MQTT', { selector: 'p' })).closest('li');
  expect(row).not.toHaveTextContent('ต่างจาก'); // no long explanation next to the button: the dialog says it
  await user.click(within(row).getByRole('button', { name: 'ส่งรหัสใหม่ให้ gateway' }));
  const dlg = screen.getByRole('dialog');
  // honest about the two kinds of broker (review: Mosquitto keeps only the new password after export-mqtt)
  expect(dlg).toHaveTextContent('จนกว่า gateway จะต่อด้วยรหัสใหม่ได้');
  expect(dlg).toHaveTextContent('broker ในตัว');
  expect(dlg).toHaveTextContent('Mosquitto');
  expect(dlg).toHaveTextContent('เฉพาะรหัสใหม่');
  expect(dlg).toHaveTextContent('รัน export-mqtt อีกครั้ง');
  await user.click(within(dlg).getByRole('button', { name: 'ส่งรหัสใหม่' }));
  await waitFor(() => expect(posts()).toEqual([{ url: '/api/gateways/1/remote/mqtt-password', method: 'POST', body: {} }]));
});

test('pending MQTT password change is shown with a cancel button (DELETE)', async () => {
  remote.mqttPendingAt = Date.now() - 60_000;
  const user = userEvent.setup();
  renderPage();
  expect(await screen.findByTestId('mqtt-pending')).toHaveTextContent('กำลังรอ gateway ต่อกลับ');
  const row = screen.getByText('รหัสผ่าน MQTT', { selector: 'p' }).closest('li');
  expect(screen.getByTestId('mqtt-pending')).toHaveTextContent('Mosquitto');
  expect(screen.getByTestId('mqtt-pending')).not.toHaveTextContent('ทั้งรหัสเดิมและรหัสใหม่ใช้งานได้'); // not true for Mosquitto
  expect(within(row).getByRole('button', { name: 'ส่งรหัสใหม่ให้ gateway' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'ยกเลิกการเปลี่ยนรหัส' }));
  await waitFor(() => expect(posts()).toEqual([{ url: '/api/gateways/1/remote/mqtt-password', method: 'DELETE', body: undefined }]));
});

test('a rejected action shows its Thai reason (rate limit)', async () => {
  postResult = { status: 429, error: 'rate_limited' };
  const user = userEvent.setup();
  renderPage();
  await screen.findByTestId('gateway-settings');
  await user.click(screen.getByRole('button', { name: 'รีสตาร์ท' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'รีสตาร์ท' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('ส่งคำสั่งถี่เกินไป');
});

test('without an MQTT connection the actions are disabled and the page says why', async () => {
  remote.available = false;
  renderPage();
  expect(await screen.findByText(/ส่งคำสั่งถึง gateway ไม่ได้ในตอนนี้/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'รีสตาร์ท' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'รีเฟรชสถานะ' })).toBeDisabled();
});

test('a gateway that never connected ("รอติดตั้ง") cannot be sent commands: actions are disabled and the page points to the USB install', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === '/api/system/status') {
      return res(200, { mqtt: {}, gateways: [{ id: 1, topic: 'esp32_new', name: 'esp32_new', online: false, last_seen: null, sensorsHeard: 0, mqtt: { hasPassword: true, setAt: 1 } }], db: {}, storage: {}, notifier: {}, backup: {}, snapshots: {}, uptimeS: 1, version: 'x' });
    }
    if (url === '/api/gateways/1/remote') return res(200, remote);
    return res(404, {});
  }));
  renderPage();
  expect(await screen.findByText(/ยังไม่เคยเชื่อมต่อระบบ/)).toBeInTheDocument();
  for (const l of screen.getAllByRole('link', { name: 'ติดตั้ง gateway' })) expect(l).toHaveAttribute('href', '/admin/gateways/install');
  expect(screen.getByRole('button', { name: 'รีเฟรชสถานะ' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'รีสตาร์ท' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'ตั้งชื่อ' })).toBeEnabled(); // renaming is our own database
});

test('อัปเดต is disabled until the firmware file is on the server', async () => {
  remote.firmware.otaReady = false;
  renderPage();
  await screen.findByTestId('gateway-settings');
  expect(screen.getByRole('button', { name: 'อัปเดต' })).toBeDisabled();
});

test('g5 P15: every grey button on a gateway that cannot be commanded says why (tooltip); the four "—" become one line', async () => {
  remote.available = false;
  renderPage();
  await screen.findByTestId('gateway-settings');
  for (const name of ['รีสตาร์ท', 'รีเฟรชสถานะ', 'อัปเดต', 'ส่งรหัสใหม่ให้ gateway']) {
    const b = screen.getByRole('button', { name });
    expect(b, name).toBeDisabled();
    expect(b.getAttribute('title'), name).toBe('ต้องเชื่อมต่อ MQTT broker ก่อน');
  }
  for (const b of screen.getAllByRole('button', { name: 'เปลี่ยน' })) expect(b).toHaveAttribute('title', 'ต้องเชื่อมต่อ MQTT broker ก่อน');
  expect(screen.getByTestId('no-status')).toHaveTextContent('ไม่มีข้อมูลเพราะ gateway');
  expect(screen.getByTestId('gateway-status').textContent).not.toMatch(/—/);
});

test('g5 P15: อัปเดต / ส่งรหัสใหม่ explain their own reason when the gateway can be commanded', async () => {
  remote.firmware.otaReady = false;
  remote.mqttPendingAt = Date.now();
  renderPage();
  await screen.findByTestId('gateway-settings');
  expect(screen.getByRole('button', { name: 'อัปเดต' })).toHaveAttribute('title', 'ยังไม่มีไฟล์ firmware บนเซิร์ฟเวอร์');
  const mqttBtn = screen.getByRole('button', { name: 'ส่งรหัสใหม่ให้ gateway' });
  expect(mqttBtn).toBeDisabled();
  expect(mqttBtn).toHaveAttribute('title', 'กำลังรอ gateway ต่อกลับด้วยรหัสใหม่อยู่');
  expect(screen.getByRole('button', { name: 'รีสตาร์ท' })).not.toHaveAttribute('title');
});
