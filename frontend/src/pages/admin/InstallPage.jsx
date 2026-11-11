import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { validateWifiValue, validateMqttHost } from '../../../../shared/tasmota.js';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatMac } from '../../lib/mac.js';
import { TOPIC_RE, gwLabel } from '../../lib/gateways.js';
import { detectInstallSupport } from '../../lib/gatewayInstall/capabilities.js';
import { defaultBrokerHost, BROKER_PLACEHOLDER } from '../../lib/gatewayInstall/brokerHost.js';
import { runUsbSetup, InstallError } from '../../lib/gatewayInstall/installMachine.js';
import { runFlash, FlashFailure } from '../../lib/gatewayInstall/flashSession.js';
import { installErrorMessage, STEP_LABELS, FLASH_STEP_LABELS } from '../../lib/gatewayInstall/messages.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import Field, { inputClass } from '../../components/Field.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { btnPrimary, btnSecondary } from '../../components/buttons.js';

const PVVX_FLASHER = 'https://pvvx.github.io/ATC_MiThermometer/TelinkMiFlasher.html';
const TASMOTA_WEB_INSTALLER = 'https://tasmota.github.io/install/';
const MANIFEST_URL = '/api/gateways/install/manifest';
const WAIT_BACKEND_MS = 180_000;
const SENSOR_GRACE_MS = 60_000;

const STEP_ORDER = ['gateway', 'open', 'alive', 'settings', 'restart', 'wifi', 'mqtt', 'backend'];
const STEP_TONE = { running: 'info', done: 'ok', error: 'danger', pending: 'neutral' };
const STEP_TEXT = { running: 'กำลังทำ…', done: 'เสร็จ', error: 'ไม่สำเร็จ', pending: 'รอ' };

// A port the user picked when flashing is remembered by the browser: reuse it when it is the only one.
async function pickPort({ reuse }) {
  const serial = navigator.serial;
  try {
    if (reuse) {
      const known = await serial.getPorts();
      if (known.length === 1) return known[0];
    }
    return await serial.requestPort();
  } catch (err) {
    if (err instanceof InstallError) throw err;
    throw new InstallError('no_device', err?.message ?? null); // NotFoundError = the picker was closed without choosing
  }
}

function fieldErrors(f, { needTopic }) {
  const e = {};
  if (needTopic && !TOPIC_RE.test(f.topic.trim())) e.topic = installErrorMessage('mqtt_topic_invalid');
  const s1 = validateWifiValue('ssid', f.ssid1);
  if (s1) e.ssid1 = installErrorMessage(s1);
  const p1 = validateWifiValue('password', f.password1);
  if (p1) e.password1 = installErrorMessage(p1);
  if (f.ssid2.trim() || f.password2) {
    const s2 = validateWifiValue('ssid', f.ssid2);
    if (s2) e.ssid2 = installErrorMessage(s2);
    const p2 = validateWifiValue('password', f.password2);
    if (p2) e.password2 = installErrorMessage(p2);
  }
  const hostError = validateMqttHost(f.mqttHost);
  if (hostError) e.mqttHost = installErrorMessage(hostError);
  const port = Number(f.mqttPort);
  if (!Number.isInteger(port) || port < 2 || port > 32766) e.mqttPort = installErrorMessage('mqtt_port_invalid');
  return e;
}

function Steps({ steps }) {
  return (
    <ol className="space-y-1.5 text-sm" data-testid="install-steps">
      {STEP_ORDER.filter((id) => steps[id]).map((id) => (
        <li key={id} className="flex items-center gap-2" data-step={id} data-status={steps[id].status}>
          <StatusBadge tone={STEP_TONE[steps[id].status]} className="w-16 justify-center">{STEP_TEXT[steps[id].status]}</StatusBadge>
          <span className={steps[id].status === 'pending' ? 'text-slate-400' : 'text-slate-800'}>{STEP_LABELS[id]}</span>
        </li>
      ))}
    </ol>
  );
}

// Shown instead of the install form when this browser cannot use Web Serial: the same job by hand, short version.
function ManualSteps() {
  return (
    <section className="rounded-xl bg-white p-4 shadow space-y-1 text-sm text-slate-700" data-testid="install-manual">
      <h2 className="text-base font-semibold text-slate-900">ติดตั้งด้วยมือแทน (ใช้คอมพิวเตอร์เครื่องอื่นที่เปิด Chrome / Edge ได้)</h2>
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          เสียบ ESP32 แล้วเปิด <a href={TASMOTA_WEB_INSTALLER} target="_blank" rel="noreferrer" className="text-sky-700 underline">tasmota.github.io/install</a>{' '}
          เลือกไฟล์ Tasmota32 แบบ Bluetooth (<code>tasmota32-bluetooth</code>) แล้วกด Install
        </li>
        <li>ต่อ Wi-Fi ของ IoT ให้บอร์ด แล้วเปิดหน้าเว็บของบอร์ด (IP จาก router) → Consoles → Console</li>
        <li>สร้าง gateway และรหัสผ่าน MQTT ที่หน้า <Link to="/admin/gateways" className="text-sky-700 underline">Gateway</Link> (เพิ่ม gateway แล้ว “สร้างรหัสผ่าน MQTT”)</li>
        <li>พิมพ์ใน Console: <code>Backlog Topic &lt;topic&gt;; MqttHost &lt;ที่อยู่ server&gt;; MqttPort 1883; MqttUser &lt;topic&gt;; MqttPassword &lt;รหัสผ่านที่สร้าง&gt;</code> แล้ว <code>TelePeriod 60</code> และ <code>SetOption115 1</code> ตามด้วย <code>Restart 1</code></li>
      </ol>
      <p className="text-xs text-slate-500">ขั้นตอนละเอียดอยู่ในคู่มือ docs/gateway-install.md หัวข้อ 2–3 (ไฟล์ในโฟลเดอร์ของระบบบนเครื่อง server)</p>
    </section>
  );
}

// No sensor flashing in this system: the official pvvx page, with the steps that matter.
function PvvxSection() {
  return (
    <section className="rounded-xl bg-white p-4 shadow space-y-1 text-sm text-slate-700" data-testid="install-pvvx">
      <h2 className="text-base font-semibold text-slate-900">เซนเซอร์ (LYWSD03MMC)</h2>
      <p>
        เซนเซอร์ต้องลง firmware ของ pvvx ก่อน (ทำทีละตัวจากเบราว์เซอร์ ไม่ผ่านหน้านี้):{' '}
        <a href={PVVX_FLASHER} target="_blank" rel="noreferrer" className="text-sky-700 underline">หน้าแฟลชเซนเซอร์ของ pvvx</a>
      </p>
      <ol className="list-decimal space-y-0.5 pl-5">
        <li>ใส่แบตเตอรี่ใหม่ วางเซนเซอร์ใกล้คอมพิวเตอร์ (เปิดหน้านั้นด้วย Chrome / Edge)</li>
        <li>กด Connect เลือก LYWSD03MMC → กด Do Activation → กด Custom Firmware แล้ว Start Flashing รอจนเสร็จ</li>
        <li>ตั้ง format เป็น <code>custom</code> แล้วกด Send Config</li>
        <li>จด MAC (รูปแบบ A4:C1:38:xx:xx:xx) ไว้ใช้ตอนเพิ่มเซนเซอร์เข้าระบบ</li>
      </ol>
    </section>
  );
}

// The stages of flashing with a progress bar (the library's own dialog hides its failures, in English).
function FlashProgress({ progress }) {
  const order = ['initializing', 'preparing', 'erasing', 'writing'];
  const at = order.indexOf(progress.step);
  const width = progress.step === 'writing' ? (progress.percent ?? 0) : ((Math.max(at, 0) + 1) / (order.length + 1)) * 30;
  return (
    <div className="space-y-1 text-sm" data-testid="flash-progress" role="status">
      <p className="text-slate-800">
        {FLASH_STEP_LABELS[progress.step] ?? 'กำลังแฟลช'}{progress.percent != null ? ` ${progress.percent}%` : '…'}
        <span className="text-slate-500"> — อย่าถอดสาย USB</span>
      </p>
      <div className="h-2 w-full max-w-md overflow-hidden rounded bg-slate-200" aria-hidden="true">
        <div className="h-full bg-sky-600 transition-all" style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

// pollMs / waitMs / sensorGraceMs / usbTimeouts / flashOptions: only the tests change these
export default function InstallPage({ pollMs = 3000, waitMs = WAIT_BACKEND_MS, sensorGraceMs = SENSOR_GRACE_MS, usbTimeouts, flashOptions }) {
  const support = detectInstallSupport();
  const [mode, setMode] = useState('install'); // 'install' | 'usb'
  const [info, setInfo] = useState(null);
  const [gateways, setGateways] = useState([]);
  const [addresses, setAddresses] = useState([]); // this server's IPv4 addresses (suggestions for the broker field)
  const [loadError, setLoadError] = useState(null);
  const [f, setF] = useState({
    existing: '', topic: '', name: '', ssid1: '', password1: '', ssid2: '', password2: '', mqttHost: '', mqttPort: '1883',
  });
  const [errors, setErrors] = useState({});
  const [flashed, setFlashed] = useState(false);
  const [eraseFirst, setEraseFirst] = useState(true);
  const [flashState, setFlashState] = useState({ phase: 'idle' }); // idle | running | done | failed
  const [flashProgress, setFlashProgress] = useState({ step: 'initializing', percent: null });
  const [phase, setPhase] = useState('form'); // form | running | done | failed
  const [steps, setSteps] = useState({});
  const [failure, setFailure] = useState(null); // { message, detail }
  const [result, setResult] = useState(null); // { gateway, sensors, online, ip }
  const aborted = useRef(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  useEffect(() => {
    aborted.current = false;
    Promise.all([apiFetch('/api/gateways/install/info'), apiFetch('/api/gateways')])
      .then(([i, g]) => {
        if (aborted.current) return;
        setInfo(i);
        setGateways(g.gateways ?? []);
        setF((s) => ({
          ...s,
          ssid1: i.defaults.wifiSsid, ssid2: i.defaults.wifiSsid2,
          mqttHost: defaultBrokerHost({ saved: i.defaults.mqttHost, hostname: window.location.hostname }), mqttPort: String(i.defaults.mqttPort ?? 1883),
        }));
      })
      .catch((err) => !aborted.current && setLoadError(errorMessage(err)));
    // suggestions only: a failure here must not block the page
    apiFetch('/api/gateways/install/addresses')
      .then((r) => !aborted.current && setAddresses(r.addresses ?? []))
      .catch(() => {});
    return () => { aborted.current = true; };
  }, []);

  async function flashNow() {
    aborted.current = false;
    setFlashState({ phase: 'running' });
    setFlashProgress({ step: 'initializing', percent: null });
    try {
      let port;
      try {
        port = await navigator.serial.requestPort();
      } catch (err) {
        throw new FlashFailure('no_device', { detail: err?.message ?? null }); // NotFoundError = the picker was closed without choosing
      }
      const r = await runFlash({ port, manifestUrl: MANIFEST_URL, eraseFirst, onProgress: (p) => !aborted.current && setFlashProgress(p), ...flashOptions });
      if (aborted.current) return;
      setFlashed(true);
      setFlashState({ phase: 'done', chip: r.chip });
    } catch (err) {
      if (aborted.current) return;
      const code = err instanceof FlashFailure ? err.code : 'flash_failed';
      setFlashState({ phase: 'failed', message: installErrorMessage(code), step: err.step ?? null, detail: err.detail ?? (err instanceof FlashFailure ? null : err?.message) ?? null });
    }
  }

  const existing = gateways.find((g) => String(g.id) === f.existing) ?? null;
  const setStep = (id, status, detail) => setSteps((s) => ({ ...s, [id]: { status, detail } }));

  async function start(e) {
    e.preventDefault();
    const errs = fieldErrors(f, { needTopic: !existing });
    setErrors(errs);
    if (Object.keys(errs).length) return;
    aborted.current = false;
    setFailure(null);
    setResult(null);
    setSteps(Object.fromEntries(STEP_ORDER.map((id) => [id, { status: 'pending' }])));
    setPhase('running');
    let current = 'gateway';
    try {
      // 1. the gateway and its MQTT password exist on the server (the password goes to the board only, it is never shown)
      setStep('gateway', 'running');
      let gw = existing;
      if (!gw) {
        const name = f.name.trim();
        gw = (await apiFetch('/api/gateways', { method: 'POST', body: name ? { topic: f.topic.trim(), name } : { topic: f.topic.trim() } })).gateway;
        // select it in the form, so pressing the button again after a later failure reuses it (POST again = gateway_exists)
        const created = gw;
        setGateways((list) => (list.some((g) => g.id === created.id) ? list : [...list, created]));
        setF((s) => ({ ...s, existing: String(created.id) }));
      }
      const cred = await apiFetch(`/api/gateways/${gw.id}/mqtt-password`, { method: 'POST', body: {} });
      const since = (await apiFetch(`/api/gateways/${gw.id}/install-status?since=0`)).now;
      setStep('gateway', 'done');
      // remember the WiFi names + broker (never the passwords) for the next gateway
      apiFetch('/api/gateways/install/defaults', {
        method: 'PUT',
        body: { wifiSsid: f.ssid1.trim(), wifiSsid2: f.ssid2.trim(), mqttHost: f.mqttHost.trim(), mqttPort: Number(f.mqttPort) },
      }).catch(() => {});

      // 2. over USB: settings -> restart -> WiFi -> MQTT
      current = 'open';
      const port = await pickPort({ reuse: mode === 'install' && flashed });
      const mqtt = { host: f.mqttHost.trim(), port: Number(f.mqttPort), user: gw.topic, password: cred.password, topic: gw.topic };
      const usb = await runUsbSetup({
        port,
        wifi: { ssid1: f.ssid1, password1: f.password1, ssid2: f.ssid2.trim() || undefined, password2: f.ssid2.trim() ? f.password2 : undefined },
        mqtt,
        friendlyName: gwLabel(gw) !== gw.topic ? gwLabel(gw) : f.name.trim() || undefined,
        onStep: (s) => { current = s.id; setStep(s.id, s.status, s.detail); },
        timeouts: usbTimeouts,
      });

      // 3. wait until the server itself sees the gateway (LWT Online) and its first sensor data
      current = 'backend';
      setStep('backend', 'running');
      const t0 = Date.now();
      let online = false;
      let sensors = [];
      let onlineAt = null;
      while (!aborted.current) {
        const st = await apiFetch(`/api/gateways/${gw.id}/install-status?since=${since}`);
        online = st.online;
        sensors = st.sensors;
        if (online) onlineAt ??= Date.now();
        setResult({ gateway: gw, sensors, online, ip: usb.ip });
        if (online && sensors.length > 0) break;
        if (online && Date.now() - onlineAt > sensorGraceMs) break;
        if (Date.now() - t0 > waitMs) break;
        await new Promise((r) => setTimeout(r, pollMs));
      }
      if (aborted.current) return;
      if (!online) throw new InstallError('backend_timeout');
      setStep('backend', 'done');
      setResult({ gateway: gw, sensors, online, ip: usb.ip });
      setPhase('done');
    } catch (err) {
      if (aborted.current) return;
      const code = err instanceof InstallError ? err.code : 'api_failed';
      setStep(current, 'error', err.detail);
      setFailure({ message: err instanceof InstallError ? installErrorMessage(code) : errorMessage(err), detail: err.detail ?? null });
      setPhase('failed');
    }
  }

  function reset() {
    setPhase('form');
    setSteps({});
    setResult(null);
    setFailure(null);
    setF((s) => ({ ...s, existing: '', topic: '', name: '', password1: '', password2: '' }));
    apiFetch('/api/gateways').then((g) => setGateways(g.gateways ?? [])).catch(() => {});
  }

  const header = (
    <>
      <Link to="/admin/gateways" className="text-sm text-sky-700 hover:underline">← Gateway ทั้งหมด</Link>
      <PageHeader
        title="ติดตั้ง gateway"
        description="ใส่ firmware Tasmota และตั้งค่า ESP32 จากหน้านี้ผ่านสาย USB — เหมาะกับ gateway ตัวใหม่หรือตัวที่ต่อ Wi-Fi ไม่ได้"
      />
    </>
  );

  if (!support.ok) {
    return (
      <div className="space-y-4" data-testid="install-page">
        {header}
        <Notice tone="warning"><span data-testid="install-unsupported">{support.message}</span></Notice>
        <ManualSteps />
        <PvvxSection />
      </div>
    );
  }
  if (!info) {
    return (
      <div className="space-y-4" data-testid="install-page">
        {header}
        {loadError ? <Notice tone="error">{loadError}</Notice> : <LoadingState />}
      </div>
    );
  }

  const busy = phase === 'running';
  const showForm = phase === 'form' || phase === 'failed' || busy;
  const pendingGateways = gateways.filter((g) => g.last_seen == null && !g.online);
  const ready = info.firmware.factoryReady;

  return (
    <div className="space-y-4" data-testid="install-page">
      {header}

      {phase === 'done' && result && (
        <section data-testid="install-success" className="rounded-xl border border-green-200 bg-green-50 p-4 space-y-2">
          <h2 className="text-lg font-semibold text-green-900">ติดตั้งสำเร็จ</h2>
          <p className="text-sm text-green-900">
            gateway “{gwLabel(result.gateway)}” เชื่อมต่อ Wi-Fi ({result.ip}) และออนไลน์ในระบบแล้ว
            {result.sensors.length > 0 ? ` — ได้ยินเซนเซอร์ ${result.sensors.length} ตัว` : ''}
          </p>
          {result.sensors.length > 0 ? (
            <ul className="text-sm text-slate-800 list-disc pl-5" data-testid="install-sensors">
              {result.sensors.map((s) => <li key={s.id}>{formatMac(s.mac)}{s.rssi != null ? ` · สัญญาณ ${s.rssi} dBm` : ''}</li>)}
            </ul>
          ) : (
            <Notice tone="warning">gateway ออนไลน์แล้ว แต่ยังไม่ได้ยินเซนเซอร์ — ตรวจว่าเซนเซอร์ลง firmware pvvx แล้ว (format ตั้งเป็น custom), อยู่ใกล้ gateway ไม่เกิน 2–3 ม., และมีแบตเตอรี่ ภายใน 1–2 นาทีจะปรากฏในหน้าเซนเซอร์</Notice>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <Link to="/admin/sensors" className={btnPrimary}>ไปหน้าเซนเซอร์เพื่อเพิ่มเข้าระบบ</Link>
            <Link to={`/admin/gateways/${result.gateway.id}`} className={btnSecondary}>ตั้งค่า gateway นี้</Link>
            <button type="button" className={btnSecondary} onClick={reset}>ติดตั้งตัวต่อไป</button>
          </div>
        </section>
      )}

      {showForm && (
        <form onSubmit={start} className="space-y-4" aria-busy={busy}>
          <div role="radiogroup" aria-label="โหมด" className="flex w-full rounded-md border border-slate-300 bg-white p-0.5 text-sm sm:inline-flex sm:w-auto">
            {[['install', 'ติดตั้งใหม่ (แฟลช + ตั้งค่า)'], ['usb', 'ตั้งค่าใหม่ผ่าน USB (ไม่แฟลช)']].map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={mode === id} disabled={busy} onClick={() => setMode(id)}
                className={`flex-1 rounded px-3 py-1.5 text-center leading-tight sm:flex-none ${mode === id ? 'bg-sky-600 text-white font-medium' : 'text-slate-700 hover:bg-slate-100'} disabled:opacity-60`}>{label}</button>
            ))}
          </div>

          <section className="rounded-xl bg-white p-4 shadow space-y-3">
            <h2 className="text-base font-semibold text-slate-900">1. ข้อมูล gateway</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Gateway" className={existing ? '' : 'sm:col-span-2'}>
                <select value={f.existing} onChange={set('existing')} disabled={busy} className={inputClass}>
                  <option value="">gateway ใหม่</option>
                  {gateways.map((g) => (
                    <option key={g.id} value={g.id}>{gwLabel(g)}{g.last_seen == null && !g.online ? ' (รอติดตั้ง)' : ''}</option>
                  ))}
                </select>
              </Field>
              {!existing && (
                <>
                  <Field label="Topic ของ gateway" error={errors.topic} hint="ชื่อนี้เป็นทั้ง Topic และ username ของ MQTT">
                    <input value={f.topic} onChange={set('topic')} maxLength={64} placeholder="เช่น esp32_lab1" disabled={busy} className={inputClass} autoComplete="off" />
                  </Field>
                  <Field label="ชื่อเรียก (ไม่บังคับ)">
                    <input value={f.name} onChange={set('name')} maxLength={64} placeholder="เช่น ห้องแล็บ 1" disabled={busy} className={inputClass} />
                  </Field>
                </>
              )}
              {existing && (
                <p className="text-xs text-slate-500 self-end pb-2">
                  ระบบจะสร้างรหัสผ่าน MQTT ใหม่ให้ gateway นี้ และใส่ลงบอร์ดให้อัตโนมัติ (รหัสเดิมใช้ไม่ได้อีก)
                </p>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Wi-Fi (SSID สำหรับอุปกรณ์ IoT)" error={errors.ssid1}>
                <input value={f.ssid1} onChange={set('ssid1')} disabled={busy} className={inputClass} autoComplete="off" />
              </Field>
              <Field label="รหัสผ่าน Wi-Fi" error={errors.password1}>
                <input type="password" value={f.password1} onChange={set('password1')} disabled={busy} className={inputClass} autoComplete="new-password" />
              </Field>
              <Field label="Wi-Fi สำรอง SSID (ไม่บังคับ)" error={errors.ssid2}>
                <input value={f.ssid2} onChange={set('ssid2')} disabled={busy} className={inputClass} autoComplete="off" />
              </Field>
              <Field label="รหัสผ่าน Wi-Fi สำรอง" error={errors.password2}>
                <input type="password" value={f.password2} onChange={set('password2')} disabled={busy || !f.ssid2.trim()} className={inputClass} autoComplete="new-password" />
              </Field>
              <div>
                <Field label="MQTT broker (IP หรือชื่อ server)" error={errors.mqttHost} hint={errors.mqttHost ? undefined : 'IP ของเครื่อง server ที่บอร์ดเข้าถึงได้ในเครือข่ายเดียวกับ Wi-Fi ข้างบน'}>
                  <input value={f.mqttHost} onChange={set('mqttHost')} placeholder={BROKER_PLACEHOLDER} disabled={busy} className={inputClass} autoComplete="off" />
                </Field>
                {addresses.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs" data-testid="broker-suggestions">
                    <span className="text-slate-500">IP ของเครื่อง server นี้:</span>
                    {addresses.map((a) => (
                      <button key={`${a.interface}-${a.address}`} type="button" disabled={busy}
                        onClick={() => setF((s) => ({ ...s, mqttHost: a.address }))}
                        title={a.virtual ? 'เครือข่ายเสมือน (VPN / เครื่องเสมือน) — บอร์ดมักเข้าไม่ถึง' : undefined}
                        className={`rounded-full border px-2 py-0.5 hover:bg-sky-50 disabled:opacity-60 ${f.mqttHost.trim() === a.address ? 'border-sky-500 bg-sky-50 text-sky-800' : a.virtual ? 'border-dashed border-slate-300 text-slate-500' : 'border-slate-300 text-slate-700'}`}>
                        {a.interface} · {a.address}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <Field label="พอร์ต MQTT" error={errors.mqttPort}>
                <input value={f.mqttPort} onChange={set('mqttPort')} inputMode="numeric" disabled={busy} className={inputClass} />
              </Field>
            </div>
            <p className="text-xs text-slate-500">รหัสผ่าน Wi-Fi ส่งไปที่บอร์ดโดยตรงผ่านสาย USB — ไม่ส่งมาที่เซิร์ฟเวอร์ ระบบจำเฉพาะชื่อ Wi-Fi ไว้กรอกให้ครั้งต่อไป</p>
          </section>

          {mode === 'install' && (
            <section className="rounded-xl bg-white p-4 shadow space-y-3" data-testid="install-flash">
              <h2 className="text-base font-semibold text-slate-900">2. แฟลช firmware ลงบอร์ด</h2>
              {ready ? (
                <>
                  <p className="text-sm text-slate-700">
                    เสียบบอร์ด ESP32 เข้าคอมพิวเตอร์ด้วยสาย USB (สายต้องส่งข้อมูลได้) กดปุ่มด้านล่าง เลือกพอร์ต แล้วรอจนเสร็จ (ราว 2 นาที ห้ามถอดสาย) —
                    Tasmota32-Bluetooth รุ่น {info.firmware.version}
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <button type="button" className={btnPrimary} disabled={busy || flashState.phase === 'running'} onClick={flashNow}>
                      {flashState.phase === 'failed' ? 'แฟลชอีกครั้ง' : 'แฟลช Tasmota32-Bluetooth'}
                    </button>
                    <label className="flex items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" checked={eraseFirst} onChange={(e) => setEraseFirst(e.target.checked)} disabled={busy || flashState.phase === 'running'} />
                      ล้างหน่วยความจำก่อนแฟลช (แนะนำ)
                    </label>
                  </div>
                  {flashState.phase === 'running' && <FlashProgress progress={flashProgress} />}
                  {flashState.phase === 'done' && (
                    <Notice tone="success"><span data-testid="flash-done">แฟลชเสร็จแล้ว{flashState.chip ? ` (${flashState.chip})` : ''} — ทำขั้นตอนถัดไป “ตั้งค่าบอร์ดผ่าน USB” ได้เลย (บอร์ดบูตใหม่ราว 10–20 วินาที)</span></Notice>
                  )}
                  {flashState.phase === 'failed' && (
                    <Notice tone="error">
                      <p data-testid="flash-error">{flashState.message}</p>
                      {flashState.step && <p className="mt-1 text-xs">หยุดที่ขั้น: {FLASH_STEP_LABELS[flashState.step] ?? flashState.step}</p>}
                      {flashState.detail && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-xs">รายละเอียดทางเทคนิค</summary>
                          <pre className="mt-1 whitespace-pre-wrap break-all text-xs">{flashState.detail}</pre>
                        </details>
                      )}
                    </Notice>
                  )}
                </>
              ) : (
                <Notice tone="warning">
                  ยังไม่มีไฟล์ firmware Tasmota {info.firmware.version} บนเซิร์ฟเวอร์ — ให้ผู้ดูแลเครื่อง server รัน <code>npm run fetch-firmware -w backend</code> หนึ่งครั้ง
                  (ดาวน์โหลดและตรวจ SHA-256) แล้วโหลดหน้านี้ใหม่ หรือเลือกโหมด “ตั้งค่าใหม่ผ่าน USB” ถ้าบอร์ดลง Tasmota ไว้แล้ว
                </Notice>
              )}
            </section>
          )}

          <section className="rounded-xl bg-white p-4 shadow space-y-3">
            <h2 className="text-base font-semibold text-slate-900">{mode === 'install' ? '3' : '2'}. ตั้งค่าบอร์ดผ่าน USB</h2>
            <p className="text-sm text-slate-700">
              กดปุ่มแล้วเลือกพอร์ตของบอร์ด ระบบจะส่งค่า Wi-Fi และ MQTT ให้บอร์ด รีสตาร์ท และรอจนบอร์ดต่อ Wi-Fi/MQTT ได้ แล้วรอให้เซิร์ฟเวอร์เห็น gateway ตัวนี้
              {pendingGateways.length > 0 && ` (มี gateway รอติดตั้งอยู่ ${pendingGateways.length} ตัว เลือกจากรายการข้างบนได้)`}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" className={btnPrimary} disabled={busy}>เลือกพอร์ต USB และตั้งค่า</button>
              {busy && <span className="text-sm text-slate-600" role="status">กำลังตั้งค่า อย่าถอดสาย USB…</span>}
            </div>
            {Object.keys(steps).length > 0 && <Steps steps={steps} />}
            {phase === 'failed' && failure && (
              <Notice tone="error">
                <p data-testid="install-error">{failure.message}</p>
                {failure.detail && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs">รายละเอียดทางเทคนิค</summary>
                    <pre className="mt-1 whitespace-pre-wrap break-all text-xs">{failure.detail}</pre>
                  </details>
                )}
                <p className="mt-1 text-xs">แก้ค่าด้านบนแล้วกดปุ่มอีกครั้งได้ — ถ้าเพิ่งตั้งค่าผิด ใช้โหมด “ตั้งค่าใหม่ผ่าน USB” ได้โดยไม่ต้องแฟลชใหม่</p>
              </Notice>
            )}
            {busy && result && !result.online && (
              <p className="text-sm text-slate-600" data-testid="install-waiting">บอร์ดต่อ MQTT ได้แล้ว กำลังรอให้เซิร์ฟเวอร์เห็น gateway…</p>
            )}
            {busy && result?.online && (
              <p className="text-sm text-slate-600" data-testid="install-waiting">gateway ออนไลน์แล้ว กำลังรอสัญญาณเซนเซอร์…</p>
            )}
          </section>
        </form>
      )}

      <PvvxSection />
    </div>
  );
}
