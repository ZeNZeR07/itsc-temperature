import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import InstallPage from './InstallPage.jsx';
import { createFakeTasmotaPort, createFakeSerial } from '../../lib/gatewayInstall/fakePort.js';

vi.mock('../../hooks/useSocket.js', () => ({ useSocket: () => {}, useSocketStatus: () => ({ connected: true }), useFallbackPolling: () => {} }));

const res = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const FAST = { aliveMs: 600, settleMs: 5, resultMs: 400, wifiMs: 500, wifiGraceMs: 60, mqttMs: 500, mqttGraceMs: 60, pollMs: 15 };
const WIFI_PASSWORD = 'iot-wifi-secret-77';

let calls;
let info;
let installStatus;
let gateways;
let addresses;

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body, raw: init.body });
    if (url === '/api/gateways/install/info') return res(200, info);
    if (url === '/api/gateways' && method === 'GET') return res(200, { gateways });
    if (url === '/api/gateways' && method === 'POST') return res(201, { gateway: { id: 7, topic: body.topic, name: body.name ?? body.topic } });
    if (/\/mqtt-password$/.test(url)) return res(200, { username: 'esp32_lab1', password: 'Gw-mqtt-password_123456789', setAt: 1 });
    if (url.startsWith('/api/gateways/7/install-status')) return res(200, installStatus);
    if (url === '/api/gateways/install/addresses') return res(200, { addresses });
    if (url === '/api/gateways/install/defaults') return res(200, { defaults: {} });
    return res(404, { error: 'not_found' });
  }));
}

function setSerial(port) {
  Object.defineProperty(navigator, 'serial', { value: createFakeSerial(port), configurable: true });
}

const renderPage = (flashOptions) => render(
  <MemoryRouter initialEntries={['/admin/gateways/install']}>
    <Routes>
      <Route path="/admin/gateways/install" element={<InstallPage pollMs={15} waitMs={600} sensorGraceMs={200} usbTimeouts={FAST} flashOptions={flashOptions} />} />
      <Route path="/admin/sensors" element={<p>หน้าเซนเซอร์</p>} />
    </Routes>
  </MemoryRouter>,
);

async function fillForm(user, { topic = 'esp32_lab1', name = 'ห้องแล็บ 1' } = {}) {
  await user.type(await screen.findByLabelText('Topic ของ gateway'), topic);
  await user.type(screen.getByLabelText('ชื่อเรียก (ไม่บังคับ)'), name);
  const ssid = screen.getByLabelText('Wi-Fi (SSID สำหรับอุปกรณ์ IoT)');
  await user.clear(ssid);
  await user.type(ssid, 'ITSC-IoT');
  await user.type(screen.getByLabelText('รหัสผ่าน Wi-Fi'), WIFI_PASSWORD);
}

beforeEach(() => {
  calls = [];
  gateways = [];
  addresses = [];
  info = {
    firmware: { version: '16.0.0', factoryReady: true, otaReady: true },
    defaults: { wifiSsid: '', wifiSsid2: '', mqttHost: '10.1.2.3', mqttPort: 1883 },
  };
  installStatus = { online: true, lastSeen: 5, sensors: [{ id: 5, mac: 'a4c138aabbcc', name: 'MI_A4C138AABBCC', state: 'unassigned', rssi: -70 }], now: 1000 };
  vi.stubGlobal('isSecureContext', true);
  stubFetch();
});
afterEach(() => {
  delete navigator.serial;
  vi.unstubAllGlobals();
});

test('a browser without Web Serial gets a clear Thai explanation instead of the form', async () => {
  delete navigator.serial;
  renderPage();
  expect(await screen.findByTestId('install-unsupported')).toHaveTextContent('Chrome');
  expect(screen.queryByLabelText('Topic ของ gateway')).toBeNull();
  expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
});

test('plain http (not a secure context) explains HTTPS / localhost', async () => {
  setSerial(createFakeTasmotaPort());
  vi.stubGlobal('isSecureContext', false);
  renderPage();
  expect(await screen.findByTestId('install-unsupported')).toHaveTextContent('HTTPS');
});

test('"ตั้งค่าใหม่ผ่าน USB": creates the gateway + MQTT password, sends the settings over the port, waits for the server, shows the new MACs', async () => {
  const port = createFakeTasmotaPort({ bootMs: 5 });
  setSerial(port);
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }));
  expect(screen.queryByTestId('install-flash')).toBeNull(); // no flashing in this mode
  await fillForm(user);
  await user.click(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }));

  const ok = await screen.findByTestId('install-success', {}, { timeout: 4000 });
  expect(ok).toHaveTextContent('ติดตั้งสำเร็จ');
  expect(ok).toHaveTextContent('192.168.50.77');
  expect(within(ok).getByTestId('install-sensors')).toHaveTextContent('a4:c1:38:aa:bb:cc'); // MACs with colons (lib/mac.js) like everywhere else
  expect(within(ok).getByRole('link', { name: /ไปหน้าเซนเซอร์/ })).toHaveAttribute('href', '/admin/sensors');

  // what the board got: WiFi + the MQTT credentials made by the server for this gateway name
  expect(port.config).toMatchObject({
    SSId1: 'ITSC-IoT', Password1: WIFI_PASSWORD, Topic: 'esp32_lab1', MqttHost: '10.1.2.3', MqttUser: 'esp32_lab1', MqttPassword: 'Gw-mqtt-password_123456789',
  });
  // what the server got: the gateway, a password request, the remembered NAMES - and never the WiFi password
  expect(calls.find((c) => c.method === 'POST' && c.url === '/api/gateways').body).toEqual({ topic: 'esp32_lab1', name: 'ห้องแล็บ 1' });
  expect(calls.some((c) => /\/7\/mqtt-password$/.test(c.url) && c.method === 'POST')).toBe(true);
  expect(calls.find((c) => c.url === '/api/gateways/install/defaults').body).toEqual({ wifiSsid: 'ITSC-IoT', wifiSsid2: '', mqttHost: '10.1.2.3', mqttPort: 1883 });
  expect(calls.map((c) => c.raw ?? '').join('\n')).not.toContain(WIFI_PASSWORD);
  expect(port.closed).toBe(true);
});

test('input problems are shown under the fields and nothing is sent to the server', async () => {
  setSerial(createFakeTasmotaPort());
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }));
  await user.clear(screen.getByLabelText('MQTT broker (IP หรือชื่อ server)'));
  await user.type(screen.getByLabelText('MQTT broker (IP หรือชื่อ server)'), 'srv.local');
  await user.type(screen.getByLabelText('Topic ของ gateway'), 'bad topic');
  await user.type(screen.getByLabelText('รหัสผ่าน Wi-Fi'), 'short');
  await user.click(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }));
  expect(await screen.findByText(/ห้ามลงท้ายด้วย \.local/)).toBeInTheDocument();
  expect(screen.getByText(/อย่างน้อย 8 ตัวอักษร/)).toBeInTheDocument();
  expect(screen.getByText(/Topic ใช้ได้เฉพาะตัวอักษรอังกฤษ/)).toBeInTheDocument();
  expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
});

test.each([
  [{ wifi: 'bad_password' }, /รหัสผ่าน Wi-Fi ไม่ถูกต้อง/, 'wifi'],
  [{ wifi: 'not_found' }, /หา Wi-Fi ชื่อนี้ไม่เจอ/, 'wifi'],
  [{ mqtt: 'rc5' }, /broker ปฏิเสธชื่อผู้ใช้\/รหัสผ่าน/, 'mqtt'],
  [{ mqtt: 'unreachable' }, /ต่อ broker ไม่ได้/, 'mqtt'],
  [{ silent: true }, /บอร์ดไม่ตอบ/, 'alive'],
  [{ busy: true }, /มีโปรแกรมหรือแท็บอื่นใช้พอร์ตนี้อยู่/, 'open'],
])('failure %j shows a Thai explanation on the right step', async (portOpts, message, step) => {
  setSerial(createFakeTasmotaPort({ bootMs: 5, ...portOpts }));
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }));
  await fillForm(user);
  await user.click(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }));
  expect(await screen.findByTestId('install-error', {}, { timeout: 4000 })).toHaveTextContent(message);
  expect(screen.getByTestId('install-steps').querySelector(`[data-step="${step}"]`)).toHaveAttribute('data-status', 'error');
  expect(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' })).toBeEnabled(); // can try again
  expect(document.body.textContent).not.toContain(WIFI_PASSWORD);
});

test('no device chosen in the browser picker -> "ยังไม่ได้เลือกอุปกรณ์"', async () => {
  const notFound = Object.assign(new Error('No port selected by the user.'), { name: 'NotFoundError' });
  Object.defineProperty(navigator, 'serial', { value: { getPorts: async () => [], requestPort: async () => { throw notFound; } }, configurable: true });
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }));
  await fillForm(user);
  await user.click(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }));
  expect(await screen.findByTestId('install-error')).toHaveTextContent('ยังไม่ได้เลือกอุปกรณ์');
});

test('retry after a failure (the page says "กดปุ่มอีกครั้งได้") reuses the gateway it just created instead of creating it again', async () => {
  const notFound = Object.assign(new Error('No port selected by the user.'), { name: 'NotFoundError' });
  Object.defineProperty(navigator, 'serial', { value: { getPorts: async () => [], requestPort: async () => { throw notFound; } }, configurable: true });
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }));
  await fillForm(user);
  await user.click(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }));
  expect(await screen.findByTestId('install-error')).toHaveTextContent('ยังไม่ได้เลือกอุปกรณ์');
  setSerial(createFakeTasmotaPort({ bootMs: 20 }));
  await user.click(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }));
  expect(await screen.findByText('ติดตั้งสำเร็จ', {}, { timeout: 8000 })).toBeInTheDocument();
  expect(calls.filter((c) => c.url === '/api/gateways' && c.method === 'POST')).toHaveLength(1);
}, 15000);

test('the server never sees the gateway -> the MQTT-not-reaching-the-server message', async () => {
  installStatus = { online: false, lastSeen: null, sensors: [], now: 1000 };
  setSerial(createFakeTasmotaPort({ bootMs: 5 }));
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }));
  await fillForm(user);
  await user.click(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }));
  expect(await screen.findByTestId('install-error', {}, { timeout: 4000 })).toHaveTextContent('เซิร์ฟเวอร์ยังไม่เห็น gateway');
});

test('online but no sensor heard -> success with a hint about the sensors (not an error)', async () => {
  installStatus = { online: true, lastSeen: 5, sensors: [], now: 1000 };
  setSerial(createFakeTasmotaPort({ bootMs: 5 }));
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }));
  await fillForm(user);
  await user.click(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }));
  const ok = await screen.findByTestId('install-success', {}, { timeout: 4000 });
  expect(ok).toHaveTextContent('ยังไม่ได้ยินเซนเซอร์');
});

test('install mode: the flash button is there when the firmware is on the server, and says what to do when it is not', async () => {
  setSerial(createFakeTasmotaPort());
  const { unmount } = renderPage();
  const flash = await screen.findByTestId('install-flash');
  expect(within(flash).getByRole('button', { name: 'แฟลช Tasmota32-Bluetooth' })).toBeInTheDocument();
  unmount();
  info.firmware.factoryReady = false;
  renderPage();
  expect(await screen.findByText(/npm run fetch-firmware/)).toBeInTheDocument();
});

test('an existing "รอติดตั้ง" gateway can be picked instead of typing a topic; the pvvx flasher is linked', async () => {
  gateways = [{ id: 7, topic: 'esp32_lab1', name: 'ห้องแล็บ 1', online: 0, last_seen: null }];
  setSerial(createFakeTasmotaPort());
  const user = userEvent.setup();
  renderPage();
  await user.selectOptions(await screen.findByLabelText('Gateway'), '7');
  expect(screen.queryByLabelText('Topic ของ gateway')).toBeNull();
  expect(screen.getByRole('link', { name: /หน้าแฟลชเซนเซอร์ของ pvvx/ })).toHaveAttribute('href', 'https://pvvx.github.io/ATC_MiThermometer/TelinkMiFlasher.html');
});

const MANIFEST = { name: 'Tasmota', builds: [{ chipFamily: 'ESP32', parts: [{ path: '/api/firmware/x.bin', offset: 0 }] }] };

test('flash button: progress is shown, the erase choice reaches the flasher, and "แฟลชเสร็จแล้ว" appears when it is done', async () => {
  setSerial(createFakeTasmotaPort());
  const user = userEvent.setup();
  const flashFn = vi.fn(async (onEvent) => {
    onEvent({ state: 'initializing', message: 'Initialized. Found ESP32', chipFamily: 'ESP32' });
    onEvent({ state: 'writing', message: 'p', details: { percentage: 55 } });
    await new Promise((r) => setTimeout(r, 30));
    onEvent({ state: 'finished', message: 'All done!' });
  });
  renderPage({ flashFn, loadManifest: async () => MANIFEST });
  await user.click(await screen.findByLabelText('ล้างหน่วยความจำก่อนแฟลช (แนะนำ)')); // default is on -> off
  await user.click(screen.getByRole('button', { name: 'แฟลช Tasmota32-Bluetooth' }));
  expect(await screen.findByText(/เขียน firmware ลงบอร์ด 55%/)).toBeInTheDocument();
  expect(await screen.findByTestId('flash-done')).toHaveTextContent('แฟลชเสร็จแล้ว (ESP32)');
  expect(flashFn).toHaveBeenCalledWith(expect.any(Function), expect.anything(), '/api/gateways/install/manifest', MANIFEST, false);
});

test('flash failure: a Thai message, the step where it stopped and the technical detail (not the English text of the library); the button offers a retry', async () => {
  setSerial(createFakeTasmotaPort());
  const user = userEvent.setup();
  const flashFn = vi.fn(async (onEvent) => {
    onEvent({ state: 'initializing', message: 'Initializing...' });
    onEvent({ state: 'error', message: 'Failed to initialize. Try resetting your device', details: { error: 'failed_initialize', details: new Error('Failed to connect: timeout') } });
  });
  renderPage({ flashFn, loadManifest: async () => MANIFEST });
  await user.click(await screen.findByRole('button', { name: 'แฟลช Tasmota32-Bluetooth' }));
  const err = await screen.findByTestId('flash-error');
  expect(err).toHaveTextContent('แฟลชไม่สำเร็จ: ติดต่อชิปบนบอร์ดไม่ได้');
  expect(err).toHaveTextContent('BOOT');
  expect(err.parentElement).toHaveTextContent('หยุดที่ขั้น: เชื่อมต่อชิป ESP32');
  expect(err.parentElement).toHaveTextContent('Failed to connect: timeout');
  expect(screen.queryByText(/Try resetting your device/)).toBeNull();
  expect(screen.getByRole('button', { name: 'แฟลชอีกครั้ง' })).toBeEnabled();
});

test('flash: closing the port picker without choosing -> "ยังไม่ได้เลือกอุปกรณ์", nothing is flashed', async () => {
  const port = createFakeTasmotaPort();
  setSerial(port);
  navigator.serial.requestPort = async () => { throw Object.assign(new Error('No port selected by the user.'), { name: 'NotFoundError' }); };
  const user = userEvent.setup();
  const flashFn = vi.fn();
  renderPage({ flashFn, loadManifest: async () => MANIFEST });
  await user.click(await screen.findByRole('button', { name: 'แฟลช Tasmota32-Bluetooth' }));
  expect(await screen.findByTestId('flash-error')).toHaveTextContent('ยังไม่ได้เลือกอุปกรณ์');
  expect(flashFn).not.toHaveBeenCalled();
});

test('the page itself says how to install by hand and how to flash a sensor (no pointer to a file in the repository as the only help)', async () => {
  setSerial(createFakeTasmotaPort());
  renderPage();
  const pvvx = await screen.findByTestId('install-pvvx');
  expect(pvvx).toHaveTextContent('Do Activation');
  expect(pvvx).toHaveTextContent('custom');
  expect(screen.queryByText(/docs\/gateway-install\.md/)).toBeNull();
});

test('broker host: with nothing saved and the page opened on localhost the field is EMPTY (a board cannot reach localhost) and says what to type', async () => {
  info.defaults.mqttHost = '';
  setSerial(createFakeTasmotaPort());
  renderPage();
  const field = await screen.findByLabelText('MQTT broker (IP หรือชื่อ server)');
  expect(field).toHaveValue('');
  expect(field).toHaveAttribute('placeholder', 'เช่น 192.168.137.1'); // short: a long placeholder was cut off on a phone
  expect(screen.getByText(/IP ของเครื่อง server ที่บอร์ดเข้าถึงได้/)).toBeInTheDocument(); // the explanation lives in the hint
});

test('broker host: a remembered "localhost" from an older version is not pre-filled either', async () => {
  info.defaults.mqttHost = 'localhost';
  setSerial(createFakeTasmotaPort());
  renderPage();
  expect(await screen.findByLabelText('MQTT broker (IP หรือชื่อ server)')).toHaveValue('');
});

test('broker host: the server own addresses are offered as buttons with the interface name; a click fills the field', async () => {
  info.defaults.mqttHost = '';
  addresses = [{ address: '192.168.137.1', interface: 'Local Area Connection* 3' }, { address: '10.42.0.217', interface: 'Ethernet' }];
  setSerial(createFakeTasmotaPort());
  const user = userEvent.setup();
  renderPage();
  const field = await screen.findByLabelText('MQTT broker (IP หรือชื่อ server)');
  const suggestions = await screen.findByTestId('broker-suggestions');
  expect(within(suggestions).getByRole('button', { name: /Ethernet.*10.42.0.217/ })).toBeInTheDocument();
  await user.click(within(suggestions).getByRole('button', { name: /192.168.137.1/ }));
  expect(field).toHaveValue('192.168.137.1');
});

test('broker host: localhost / 127.x / ::1 are refused with a clear message and nothing is sent to the server', async () => {
  setSerial(createFakeTasmotaPort());
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('radio', { name: /ตั้งค่าใหม่ผ่าน USB/ }));
  await fillForm(user);
  for (const bad of ['localhost', '127.0.0.1', '::1']) {
    const field = screen.getByLabelText('MQTT broker (IP หรือชื่อ server)');
    await user.clear(field);
    await user.type(field, bad);
    await user.click(screen.getByRole('button', { name: 'เลือกพอร์ต USB และตั้งค่า' }));
    expect(await screen.findByText('บอร์ดต่อ localhost ไม่ได้ — ใส่ IP ของเครื่อง server ที่บอร์ดเข้าถึงได้'), bad).toBeInTheDocument();
    // the error replaces the hint (one line under the field, not three saying the same thing)
    expect(screen.queryByText(/IP ของเครื่อง server ที่บอร์ดเข้าถึงได้ในเครือข่าย/), bad).not.toBeInTheDocument();
  }
  expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
});

test('broker host: virtual interfaces (VPN / Hyper-V) stay in the list, last, with a warning tooltip', async () => {
  info.defaults.mqttHost = '';
  addresses = [{ address: '192.168.137.1', interface: 'Mobile Hotspot', virtual: false }, { address: '100.78.0.44', interface: 'Tailscale', virtual: true }];
  setSerial(createFakeTasmotaPort());
  renderPage();
  const suggestions = await screen.findByTestId('broker-suggestions');
  const buttons = within(suggestions).getAllByRole('button');
  expect(buttons.map((b) => b.textContent)).toEqual(['Mobile Hotspot · 192.168.137.1', 'Tailscale · 100.78.0.44']);
  expect(buttons[0]).not.toHaveAttribute('title');
  expect(buttons[1]).toHaveAttribute('title', expect.stringContaining('เข้าไม่ถึง'));
});
