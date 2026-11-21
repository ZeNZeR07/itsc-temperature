// Control page for the MQTT simulator (dev only). Plain JS, no build step. Talks to the JSON API of the same server.
const POLL_MS = 3000;

const SCENARIO_LABEL = {
  normal: 'ปกติ',
  ac_fault: 'แอร์เสีย (ตัวที่ 3 ร้อนขึ้นเรื่อย ๆ)',
  sensor_offline: 'เซนเซอร์ตัวที่ 2 หายไป',
  low_battery: 'แบตเตอรี่ตัวที่ 1 ต่ำ',
};
const SCENARIO_SHORT = {
  normal: 'ปกติ',
  ac_fault: 'แอร์เสีย',
  sensor_offline: 'เซนเซอร์หายไป',
  low_battery: 'แบตเตอรี่ต่ำ',
};
const PRESET_BUTTONS = [
  ['hot', 'ร้อนเกิน (30 °C)'],
  ['cold', 'เย็นเกิน (15 °C)'],
  ['lowBattery', 'แบตต่ำ (15%)'],
  ['weakSignal', 'สัญญาณอ่อน (-90 dBm)'],
];
const FIELDS = [
  { key: 'temp', label: 'อุณหภูมิ', unit: '°C', step: '0.1', hint: 'ห้องร้อนหรือเย็นแค่ไหน', limit: 'temp' },
  { key: 'humidity', label: 'ความชื้น', unit: '%', step: '0.1', hint: 'ความชื้นในอากาศ', limit: 'humidity' },
  { key: 'battery', label: 'แบตเตอรี่', unit: '%', step: '1', hint: 'ไฟที่เหลือในเซนเซอร์', limit: 'battery' },
  { key: 'rssi', label: 'สัญญาณ', unit: 'dBm', step: '1', hint: 'ติดลบมาก = อ่อน', limit: 'rssi' },
];

const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) el.append(c);
  return el;
}

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(path, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error('ติดต่อตัวจำลองไม่ได้ (ตัวจำลองอาจถูกปิดอยู่)');
  }
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  if (!res.ok) throw new Error(json?.error ?? `เกิดข้อผิดพลาด (${res.status})`);
  return json;
}

// ---- small helpers -------------------------------------------------------------------------------------------------

const timeFmt = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const fmtTime = (ms) => (ms ? timeFmt.format(new Date(ms)) : '—');
const fmtNum = (n, d) => Number(n).toFixed(d);

function showError(el, message) {
  el.textContent = message ?? '';
  el.hidden = !message;
}

let state = null;

// Runs an API call, shows its error inline, and re-renders from the answer.
async function act(errEl, fn, invalidInput) {
  try {
    state = await fn();
    showError(errEl, '');
    invalidInput?.removeAttribute('aria-invalid');
    render();
    return true;
  } catch (e) {
    showError(errEl, e.message);
    invalidInput?.setAttribute('aria-invalid', 'true');
    return false;
  }
}

// a two-step button: the first click arms it, the second (within 4 s) does it
function twoStep(button, armedText, run) {
  const text = button.textContent;
  let timer = null;
  button.addEventListener('click', () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
      button.textContent = text;
      button.classList.remove('confirm');
      run();
      return;
    }
    button.textContent = armedText;
    button.classList.add('confirm');
    timer = setTimeout(() => {
      timer = null;
      button.textContent = text;
      button.classList.remove('confirm');
    }, 4000);
  });
}

const idle = (el) => document.activeElement !== el && el.getAttribute('aria-invalid') !== 'true';

// ---- header + gateway ----------------------------------------------------------------------------------------------

function renderStatus(meta, gateway) {
  const box = $('status');
  box.replaceChildren(
    h('span', {}, 'โบรกเกอร์ ', h('b', { class: 'mono' }, meta.brokerUrl)),
    h('span', {}, 'หัวข้อ ', h('b', { class: 'mono' }, meta.sensorTopic)),
    h('span', {}, h('span', { class: `dot ${meta.connected ? 'on' : 'off'}` }), h('b', {}, meta.connected ? 'เชื่อมต่อแล้ว' : 'ยังไม่ได้เชื่อมต่อ')),
    h('span', {}, 'เกตเวย์ ', h('span', { class: `dot ${gateway.online ? 'on' : 'off'}` }), h('b', {}, gateway.online ? 'ออนไลน์' : 'ออฟไลน์ (ปิดเอง)')),
    h('span', {}, 'ส่งล่าสุด ', h('b', {}, fmtTime(meta.lastPublishAt))),
  );
}

function renderGateway() {
  const g = state.gateway;
  const lim = state.limits;
  const sel = $('gw-scenario');
  if (!sel.options.length) {
    for (const s of state.scenarios) sel.append(h('option', { value: s }, SCENARIO_LABEL[s] ?? s));
  }
  $('gw-online').checked = g.online;
  if (idle(sel)) sel.value = g.scenario;
  const iv = $('gw-interval');
  iv.min = lim.intervalSec.min;
  iv.max = lim.intervalSec.max;
  if (idle(iv)) iv.value = g.intervalSec;
  $('gw-flap').checked = g.flapEnabled;
  const fp = $('gw-flap-period');
  fp.min = lim.flapPeriodSec.min;
  fp.max = lim.flapPeriodSec.max;
  if (idle(fp)) fp.value = g.flapPeriodSec;
}

function wireGateway() {
  const err = $('gw-error');
  const patch = (body, input) => act(err, () => call('PATCH', '/api/gateway', body), input);
  $('gw-online').addEventListener('change', (e) => patch({ online: e.target.checked }));
  $('gw-scenario').addEventListener('change', (e) => patch({ scenario: e.target.value }));
  $('gw-interval').addEventListener('change', (e) => patch({ intervalSec: Number(e.target.value) }, e.target));
  $('gw-flap').addEventListener('change', (e) => patch({ flapEnabled: e.target.checked }));
  $('gw-flap-period').addEventListener('change', (e) => patch({ flapPeriodSec: Number(e.target.value) }, e.target));
  $('gw-now').addEventListener('click', () => act(err, () => call('POST', '/api/gateway/publish-now', {})));
  twoStep($('gw-reset'), 'กดอีกครั้งเพื่อรีเซ็ต', () => act(err, () => call('POST', '/api/reset', {})));
}

// ---- sensors -------------------------------------------------------------------------------------------------------

const cards = new Map(); // mac -> { root, ...parts }

function createCard(mac) {
  const url = `/api/sensors/${encodeURIComponent(mac)}`;
  const err = h('p', { class: 'error', role: 'alert', hidden: true });
  const patch = (body, input) => act(err, () => call('PATCH', url, body), input);

  const sendSwitch = h('input', { type: 'checkbox', role: 'switch', class: 'switch', onchange: (e) => patch({ send: e.target.checked }) });
  const order = h('span', { class: 'sensor-no' });
  const title = h('div', {}, order, h('div', { class: 'sensor-mac' }, mac));
  const autoBtn = h('button', { type: 'button', onclick: () => patch({ mode: 'auto' }) }, 'อัตโนมัติ');
  const manualBtn = h('button', { type: 'button', onclick: () => patch({ mode: 'manual' }) }, 'กำหนดเอง');
  const latestCap = h('span', { class: 'cap' });
  const latestVals = h('span', { class: 'vals' });
  const latest = h('div', { class: 'latest' }, latestCap, latestVals);

  const inputs = {};
  const fieldBoxes = FIELDS.map((f) => {
    const input = h('input', {
      type: 'number', class: 'num', id: `f-${mac}-${f.key}`, step: f.step, // no inputmode: iOS "decimal" keyboards have no minus sign (-90 dBm, -5 °C)
      onchange: (e) => {
        const raw = e.target.value.trim();
        patch({ manual: { [f.key]: raw === '' ? NaN : Number(raw) } }, e.target);
      },
    });
    inputs[f.key] = input;
    return h('div', { class: 'field' },
      h('label', { class: 'field-label', for: input.id }, f.label, ' ', h('span', {}, `(${f.unit})`)),
      input,
      h('p', { class: 'hint' }, f.hint));
  });
  const fields = h('div', { class: 'fields' }, fieldBoxes);

  const presets = h('div', { class: 'presets' },
    PRESET_BUTTONS.map(([key, text]) => h('button', { type: 'button', class: 'btn small', onclick: () => act(err, () => call('POST', `${url}/preset`, { preset: key })) }, text)));

  const removeBtn = h('button', { type: 'button', class: 'link-danger' }, 'ลบออกจากตัวจำลอง');
  twoStep(removeBtn, 'กดอีกครั้งเพื่อลบ', () => act(err, () => call('DELETE', url)));

  const root = h('article', { class: 'card sensor' },
    h('div', { class: 'sensor-head' }, title, h('label', { class: 'send-switch' }, 'ส่งข้อมูล', sendSwitch)),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'โหมดค่าของเซนเซอร์' }, autoBtn, manualBtn),
    latest, fields, err, presets,
    h('div', { class: 'sensor-foot' }, removeBtn));
  return { root, order, sendSwitch, autoBtn, manualBtn, latest, latestCap, latestVals, fields, inputs };
}

function updateCard(c, s, index) {
  const lim = state.limits;
  const gwOff = !state.gateway.online;
  c.order.textContent = `ตัวที่ ${index + 1}`;
  c.sendSwitch.checked = s.send;
  c.root.classList.toggle('off', !s.send || gwOff);
  const manual = s.mode === 'manual';
  c.autoBtn.setAttribute('aria-pressed', String(!manual));
  c.manualBtn.setAttribute('aria-pressed', String(manual));
  c.fields.hidden = !manual;

  // what the card says it is doing right now (switches act at once; the sent values only change on the next round)
  const quiet = gwOff ? 'เกตเวย์ปิดอยู่ — ไม่ได้ส่งข้อมูล'
    : !s.send ? 'ปิดส่งข้อมูลอยู่ — เซนเซอร์ตัวนี้เงียบ (ออฟไลน์)'
      : s.hiddenBy ? `ถูกซ่อนโดยสถานการณ์ "${SCENARIO_SHORT[s.hiddenBy] ?? s.hiddenBy}" — ไม่ได้ส่งในรอบล่าสุด`
        : null;
  c.latest.classList.toggle('none', quiet !== null || !s.last);
  if (quiet) {
    c.latestCap.textContent = 'ค่าที่ส่งล่าสุด';
    c.latestVals.replaceChildren(h('span', {}, quiet));
  } else if (s.last) {
    c.latestCap.textContent = `ค่าที่ส่งล่าสุด · ${fmtTime(s.last.at)}`;
    c.latestVals.replaceChildren(
      h('span', {}, `${fmtNum(s.last.temp, 1)} °C`),
      h('span', {}, `${fmtNum(s.last.humidity, 1)} %`),
      h('span', {}, `แบต ${fmtNum(s.last.battery, 0)} %`),
      h('span', {}, `${fmtNum(s.last.rssi, 0)} dBm`));
  } else {
    c.latestCap.textContent = 'ค่าที่ส่งล่าสุด';
    c.latestVals.replaceChildren(h('span', {}, 'ยังไม่ได้ส่ง — รอรอบถัดไป'));
  }

  for (const f of FIELDS) {
    const input = c.inputs[f.key];
    input.min = lim[f.limit].min;
    input.max = lim[f.limit].max;
    if (idle(input)) input.value = s.manual[f.key];
  }
}

function renderSensors() {
  const box = $('sensors');
  const seen = new Set();
  state.sensors.forEach((s, i) => {
    seen.add(s.mac);
    let c = cards.get(s.mac);
    if (!c) {
      c = createCard(s.mac);
      cards.set(s.mac, c);
    }
    updateCard(c, s, i);
  });
  for (const [mac, c] of cards) {
    if (!seen.has(mac)) {
      c.root.remove();
      cards.delete(mac);
    }
  }
  // keep the DOM order = server order
  let prev = null;
  for (const s of state.sensors) {
    const root = cards.get(s.mac).root;
    if (root.previousElementSibling !== prev || root.parentElement !== box) box.insertBefore(root, prev ? prev.nextSibling : box.firstChild);
    prev = root;
  }
  let empty = box.querySelector('.empty');
  if (!state.sensors.length) {
    if (!empty) box.append(h('p', { class: 'empty' }, 'ยังไม่มีเซนเซอร์ในตัวจำลอง — เพิ่มได้ด้านล่าง หรือกด "รีเซ็ตทั้งหมด" เพื่อกลับไปค่าเริ่มต้น'));
  } else {
    empty?.remove();
  }
}

// the add form is pre-filled with the next free 02:51:4d:00:00:NN, unless the user is typing / has typed something else
let suggestedMac = '';
function renderAdd() {
  const input = $('add-mac');
  if (idle(input) && (input.value === '' || input.value === suggestedMac)) input.value = state.nextMac ?? '';
  suggestedMac = state.nextMac ?? '';
}

function wireAdd() {
  const err = $('add-error');
  $('add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('add-mac');
    const ok = await act(err, () => call('POST', '/api/sensors', { mac: input.value }), input);
    if (ok) {
      input.value = state.nextMac ?? '';
      suggestedMac = input.value;
    }
  });
}

// ---- main loop -----------------------------------------------------------------------------------------------------

function render() {
  renderStatus(state.meta, state.gateway);
  renderGateway();
  renderSensors();
  renderAdd();
}

async function poll() {
  try {
    state = await call('GET', '/api/state');
    render();
  } catch (e) {
    $('status').replaceChildren(h('span', {}, h('span', { class: 'dot off' }), h('b', {}, e.message)));
  }
}

wireGateway();
wireAdd();
poll();
setInterval(poll, POLL_MS);
