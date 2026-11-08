import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { validateWifiValue } from '../../../../shared/tasmota.js';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatMac } from '../../lib/mac.js';
import { TOPIC_RE, gwLabel } from '../../lib/gateways.js';
import { detectInstallSupport } from '../../lib/gatewayInstall/capabilities.js';
import { runUsbSetup, InstallError } from '../../lib/gatewayInstall/installMachine.js';
import { installErrorMessage, STEP_LABELS } from '../../lib/gatewayInstall/messages.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import Field, { inputClass } from '../../components/Field.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { btnPrimary, btnSecondary } from '../../components/buttons.js';

const PVVX_FLASHER = 'https://pvvx.github.io/ATC_MiThermometer/TelinkMiFlasher.html';
const WAIT_BACKEND_MS = 180_000;
const SENSOR_GRACE_MS = 60_000;

const STEP_ORDER = ['gateway', 'open', 'alive', 'settings', 'restart', 'wifi', 'mqtt', 'backend'];
const STEP_TONE = { running: 'info', done: 'ok', error: 'danger', pending: 'neutral' };
const STEP_TEXT = { running: 'กำลังทำ…', done: 'เสร็จ', error: 'ไม่สำเร็จ', pending: 'รอ' };

// A port the user picked earlier in the esp-web-tools window is remembered by the browser: reuse it when it is the only one.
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
  const host = f.mqttHost.trim();
  if (!host) e.mqttHost = installErrorMessage('mqtt_host_required');
  else if (/\.local$/i.test(host)) e.mqttHost = installErrorMessage('mqtt_host_local');
  else if (/[\s;]/.test(host)) e.mqttHost = installErrorMessage('value_forbidden_char');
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

// pollMs / waitMs / sensorGraceMs / usbTimeouts: only the tests change these
export default function InstallPage({ pollMs = 3000, waitMs = WAIT_BACKEND_MS, sensorGraceMs = SENSOR_GRACE_MS, usbTimeouts }) {
  const support = detectInstallSupport();
  const [mode, setMode] = useState('install'); // 'install' | 'usb'
  const [info, setInfo] = useState(null);
  const [gateways, setGateways] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [f, setF] = useState({
    existing: '', topic: '', name: '', ssid1: '', password1: '', ssid2: '', password2: '', mqttHost: '', mqttPort: '1883',
  });
  const [errors, setErrors] = useState({});
  const [flashed, setFlashed] = useState(false);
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
          mqttHost: i.defaults.mqttHost || window.location.hostname, mqttPort: String(i.defaults.mqttPort ?? 1883),
        }));
      })
      .catch((err) => !aborted.current && setLoadError(errorMessage(err)));
    return () => { aborted.current = true; };
  }, []);

  // esp-web-tools (a custom element that does the flashing) is loaded only when it is needed: it is a big bundle.
  const canFlash = support.ok && mode === 'install' && info?.firmware?.factoryReady;
  useEffect(() => {
    if (canFlash) import('esp-web-tools/dist/web/install-button.js').catch(() => {});
  }, [canFlash]);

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
        <p className="text-sm text-slate-600">ติดตั้งด้วยมือแทนได้: ดูขั้นตอนใน <code>docs/gateway-install.md</code> (หัวข้อ 2–3)</p>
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
          <div role="radiogroup" aria-label="โหมด" className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-sm">
            {[['install', 'ติดตั้งใหม่ (แฟลช + ตั้งค่า)'], ['usb', 'ตั้งค่าใหม่ผ่าน USB (ไม่แฟลช)']].map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={mode === id} disabled={busy} onClick={() => setMode(id)}
                className={`rounded px-3 py-1.5 ${mode === id ? 'bg-sky-600 text-white font-medium' : 'text-slate-700 hover:bg-slate-100'} disabled:opacity-60`}>{label}</button>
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
              <Field label="MQTT broker (IP หรือชื่อ server)" error={errors.mqttHost} hint="ที่อยู่ที่ gateway ต่อถึงได้จาก Wi-Fi ข้างบน (ห้ามลงท้าย .local)">
                <input value={f.mqttHost} onChange={set('mqttHost')} disabled={busy} className={inputClass} autoComplete="off" />
              </Field>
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
                    <esp-web-install-button manifest="/api/gateways/install/manifest">
                      <button slot="activate" type="button" className={btnPrimary} disabled={busy}>แฟลช Tasmota32-Bluetooth</button>
                      <span slot="unsupported">เบราว์เซอร์นี้ใช้ไม่ได้</span>
                      <span slot="not-allowed">ต้องเปิดผ่าน HTTPS หรือ localhost</span>
                    </esp-web-install-button>
                    <label className="flex items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" checked={flashed} onChange={(e) => setFlashed(e.target.checked)} disabled={busy} />
                      แฟลชเสร็จแล้ว (หน้าต่างแฟลชแสดง “Installation complete”)
                    </label>
                  </div>
                  <details className="text-sm text-slate-700">
                    <summary className="cursor-pointer text-slate-600">แฟลชไม่สำเร็จ?</summary>
                    <ul className="mt-1 list-disc pl-5 space-y-0.5">
                      <li>ไม่เห็นพอร์ตในรายการ: เปลี่ยนสาย USB เป็นสายที่ส่งข้อมูลได้ หรือติดตั้งไดรเวอร์ CP210x / CH340 ของบอร์ด</li>
                      <li>ขึ้น “Failed to initialize / connecting…”: กดปุ่ม BOOT บนบอร์ดค้างไว้ตอนเริ่มแฟลช แล้วปล่อยเมื่อเริ่มเขียน</li>
                      <li>พอร์ตถูกใช้อยู่: ปิดโปรแกรมอื่นที่เปิดพอร์ต (Arduino IDE, PuTTY, แท็บอื่น)</li>
                      <li>ใช้ไฟจากคอมพิวเตอร์ไม่พอ: เสียบช่อง USB หลังเครื่องหรือใช้ฮับที่มีไฟเลี้ยง</li>
                    </ul>
                  </details>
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

      <section className="rounded-xl bg-white p-4 shadow space-y-1 text-sm text-slate-700">
        <h2 className="text-base font-semibold text-slate-900">เซนเซอร์ (LYWSD03MMC)</h2>
        <p>
          เซนเซอร์ต้องลง firmware ของ pvvx ก่อน (ทำทีละตัวจากเบราว์เซอร์ ไม่ผ่านหน้านี้):{' '}
          <a href={PVVX_FLASHER} target="_blank" rel="noreferrer" className="text-sky-700 underline">หน้าแฟลชเซนเซอร์ของ pvvx</a>
          {' '}· ขั้นตอนละเอียดดู <code>docs/gateway-install.md</code> หัวข้อ 1
        </p>
      </section>
    </div>
  );
}
