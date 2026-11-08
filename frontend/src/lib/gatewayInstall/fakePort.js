// A fake ESP32 running Tasmota behind a Web Serial port, for unit tests and for the E2E run (no real hardware needed).
// Dependency-free on purpose: the E2E test injects this file's text into the page as `navigator.serial`.
// It understands what the install page sends (Backlog …, Status 5, Restart 1), keeps the received settings in `config`, and after
// "Restart" prints the log lines Tasmota prints for WiFi / MQTT success or failure.
//   wifi: 'ok' | 'bad_password' | 'not_found'     mqtt: 'ok' | 'rc4' | 'rc5' | 'unreachable'
export function createFakeTasmotaPort({
  wifi = 'ok', mqtt = 'ok', ip = '192.168.50.77', bootMs = 10, silent = false, busy = false, startConfigured = false,
} = {}) {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let controller = null;
  let t0 = Date.now();
  let connected = false;
  let buf = '';
  const port = { config: {}, written: [], opened: false, closed: false, openCount: 0 };

  const stamp = () => {
    const s = Date.now() - t0;
    return `${String(Math.floor(s / 3600000)).padStart(2, '0')}:${String(Math.floor(s / 60000) % 60).padStart(2, '0')}:${String(Math.floor(s / 1000) % 60).padStart(2, '0')}.${String(s % 1000).padStart(3, '0')}`;
  };
  const emit = (text) => { try { controller?.enqueue(enc.encode(`${stamp()} ${text}\r\n`)); } catch { /* port closed */ } };
  const result = (obj) => emit(`RSL: RESULT = ${JSON.stringify(obj)}`);

  async function boot() {
    t0 = Date.now();
    connected = false;
    emit('CMD: boot'); // the real banner differs; the page only looks for WIF:/MQT: lines and JSON
    await sleep(bootMs);
    const c = port.config;
    if (!c.SSId1) return;
    emit(`WIF: Connecting to AP1 ${c.SSId1} in mode 11n as ${c.Topic ?? 'tasmota'}...`);
    await sleep(bootMs);
    if (wifi === 'bad_password') { emit('WIF: Connect failed with AP incorrect password'); return; }
    if (wifi === 'not_found') { emit('WIF: Connect failed as AP cannot be reached'); return; }
    connected = true;
    emit(`WIF: Connected`);
    emit(`HTP: Web server active on ${c.Topic ?? 'tasmota'} with IP address ${ip}`);
    await sleep(bootMs);
    emit(`MQT: Attempting connection to ${c.MqttHost}:${c.MqttPort}...`);
    await sleep(bootMs);
    if (mqtt === 'ok') {
      emit('MQT: Connected (MQTT 3.1.1)');
      emit(`MQT: tele/${c.Topic}/LWT = Online (retained)`);
    } else if (mqtt === 'unreachable') {
      emit(`MQT: Connect failed to ${c.MqttHost}:${c.MqttPort}, rc -2. Retry in 10 sec`);
    } else {
      emit(`MQT: Connect failed to ${c.MqttHost}:${c.MqttPort}, rc ${mqtt === 'rc4' ? 4 : 5}. Retry in 10 sec`);
    }
  }

  function onLine(line) {
    port.written.push(line);
    if (silent) return;
    const bl = /^Backlog\s+(.*)$/i.exec(line);
    if (bl) {
      let first = null;
      for (const part of bl[1].split(';')) {
        const m = /^\s*(\S+)\s*(.*)$/.exec(part);
        if (!m) continue;
        port.config[m[1]] = m[2];
        first ??= m;
      }
      emit(`CMD: Backlog`);
      if (first) result({ [first[1]]: /pass/i.test(first[1]) ? '****' : first[2] });
      return;
    }
    if (/^Restart\s+1$/i.test(line)) { result({ Restart: 'Restarting' }); boot(); return; }
    if (/^Status\s+5$/i.test(line)) {
      result({ StatusNET: { Hostname: 'tasmota-sim', IPAddress: connected ? ip : '0.0.0.0', Gateway: '0.0.0.0' } });
      return;
    }
    result({ Command: 'Unknown' });
  }

  Object.defineProperty(port, 'readable', {
    get() {
      return port._readable;
    },
  });
  port.writable = new WritableStream({
    write(chunk) {
      buf += dec.decode(chunk);
      const parts = buf.split(/\r\n|\n|\r/);
      buf = parts.pop();
      for (const p of parts) if (p.trim()) onLine(p.trim());
    },
  });
  port.getInfo = () => ({ usbVendorId: 0x10c4, usbProductId: 0xea60 });
  port.open = async () => {
    if (busy) {
      const e = new Error('Failed to open serial port.');
      e.name = 'NetworkError';
      throw e;
    }
    port.opened = true;
    port.openCount += 1;
    port._readable = new ReadableStream({ start(c) { controller = c; } });
    t0 = Date.now();
    if (startConfigured) emit('CMD: attached');
  };
  port.close = async () => {
    port.opened = false;
    port.closed = true;
    try { controller?.close(); } catch { /* already closed */ }
  };
  return port;
}

// navigator.serial replacement around one port
export function createFakeSerial(port) {
  return { getPorts: async () => [port], requestPort: async () => port };
}
