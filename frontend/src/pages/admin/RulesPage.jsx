import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { typeTitle } from '../../lib/incidents.js';
import { usePublicSettings } from '../../hooks/usePublicSettings.js';
import { formatDurationExact, formatRange } from '../../lib/format.js';
import { btnPrimary, btnSecondary } from '../../components/buttons.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import Field from '../../components/Field.jsx';
import { DEFAULT_COVERAGE_MIN_PCT } from '../../../../shared/coverage.js';
import { toast } from '../../components/Toast.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';

// kind drives client-side validation, mirroring backend rules/routes.js (RULE_PARAMS).
// hint = short unit shown under the field; help = the longer explanation (screen readers + the "อธิบายค่าที่ตั้งได้" block once per page).
const PARAMS = {
  consecutive_min: { label: 'จำนวนนาทีติดต่อกัน', kind: 'int', hint: () => 'นาที', help: 'ต้องนอกเกณฑ์ติดกันเท่านี้จึงแจ้ง และต้องกลับเข้าเกณฑ์ติดกันเท่านี้จึงปิดเอง' },
  after_s: { label: 'ไม่มีข้อมูลเกิน (วินาที)', kind: 'int', hint: (v) => (okSec(v) ? `วินาที (= ${formatDurationExact(Number(v))})` : 'วินาที') },
  never_grace_min: {
    label: 'รอเซนเซอร์ใหม่ (นาที)', kind: 'int0', max: 1440,
    hint: (v) => (num(v) && Number(v) >= 0 ? `นาที (= ${formatDurationExact(Number(v) * 60)})` : 'นาที'),
    help: 'เซนเซอร์ใหม่ที่ยังไม่เคยส่งข้อมูลเลย — นับตั้งแต่เพิ่มเข้าระบบ ถ้าเงียบจนเกินเวลานี้จึงเปิดเหตุการณ์และส่ง Telegram (ระหว่างติดตั้งจะไม่แจ้ง) · 0 = แจ้งตามเวลา “ไม่มีข้อมูลเกิน” เหมือนเซนเซอร์อื่น',
  },
  // flap protection (offline rules): 0 switches the feature off
  grace_s: {
    label: 'ออฟไลน์ต่อเนื่องก่อนแจ้ง (วินาที)', kind: 'int0', max: 3600,
    hint: (v) => (okSec(v) ? `วินาที (= ${formatDurationExact(Number(v))})` : 'วินาที'),
    help: 'หลุดแล้วกลับมาภายในเวลานี้จะไม่เปิดเหตุการณ์และไม่ส่ง Telegram (0 = แจ้งทันที)',
  },
  reopen_within_min: {
    label: 'หลุดซ้ำภายใน (นาที)', kind: 'int0', max: 1440,
    hint: () => 'นับเป็นเหตุการณ์เดิม · 0 = ไม่ใช้',
    help: 'ถ้าหลุดอีกภายในเวลานี้หลังกลับมา ระบบเปิดเหตุการณ์เดิมซ้ำพร้อมนับจำนวนครั้ง แทนการสร้างเหตุการณ์ใหม่',
  },
  notify_window_min: {
    label: 'ส่ง Telegram ไม่ถี่กว่าทุก (นาที)', kind: 'int0', max: 1440,
    hint: () => 'ต่อเซนเซอร์/แอร์/gateway ตัวเดียวกัน · 0 = ไม่จำกัด',
    help: 'ข้อความอื่นของเซนเซอร์/แอร์/gateway ตัวเดียวกันในช่วงนี้จะรวมเป็นข้อความสรุปเมื่อครบเวลา (การแจ้งซ้ำด้านล่างไม่ถูกจำกัด)',
  },
  below_pct: { label: 'แบตเตอรี่ต่ำกว่า (%)', kind: 'pct', hint: () => '%', help: 'แจ้งเมื่อแบตต่ำกว่าค่านี้' },
  clear_pct: { label: 'กลับสู่ปกติเมื่อแบตตั้งแต่ (%)', kind: 'pct', hint: () => '%', help: 'ควรสูงกว่าค่าแจ้งเล็กน้อย กันการแจ้งสลับไปมา' },
  delta_c: { label: 'ต่างจากเกณฑ์เปรียบเทียบ (°C)', kind: 'pos', hint: () => '°C', help: 'ร้อนกว่าตั้งแต่กี่องศาจึงนับว่าผิดปกติ' },
  duration_min: { label: 'นานอย่างน้อย (นาที)', kind: 'int', hint: () => 'นาที', help: 'ต้องร้อนกว่าต่อเนื่องนานเท่านี้จึงแจ้ง' },
  clear_delta_c: { label: 'กลับสู่ปกติเมื่อต่างน้อยกว่า (°C)', kind: 'pos', hint: () => '°C' },
  clear_min: { label: 'ต้องปกตินาน (นาที)', kind: 'int', hint: () => 'นาที', help: 'ต้องปกติต่อเนื่องนานเท่านี้จึงปิดเอง' },
  // Internally the estimate's confidence = 1 − (distance to the nearest sensor) / 6 m; shown here as a distance.
  min_confidence: {
    label: 'ความใกล้เซนเซอร์ขั้นต่ำ (0–1)',
    kind: 'unit',
    hint: (v) => (num(v) && Number(v) >= 0 && Number(v) <= 1 ? `${v} = เซนเซอร์ห่างจากแอร์ไม่เกิน ${maxSensorDistance(v)} ม.` : ''),
    help: 'ใช้กฎนี้เฉพาะแอร์ที่อยู่ใกล้เซนเซอร์พอ (ค่ามาก = ต้องใกล้มาก, 0 = ไม่จำกัดระยะ) แอร์ที่ไกลเซนเซอร์เกินไปจะไม่ถูกตรวจ เพราะค่าประมาณไม่น่าเชื่อถือ',
  },
  baseline_days: { label: 'จำนวนวันย้อนหลังที่ใช้หาค่าปกติ', kind: 'int', hint: () => 'วัน', help: 'ใช้ค่าเฉลี่ยของวันก่อนหน้าเป็น “ค่าปกติ”' },
  window_min: { label: 'ช่วงเวลารอบจุดเทียบ ± (นาที)', kind: 'int', hint: () => 'นาที', help: 'เทียบกับเวลาเดียวกันของวันก่อน ๆ ± ค่านี้' },
  min_days: { label: 'จำนวนวันขั้นต่ำที่ต้องมีข้อมูล', kind: 'int', hint: () => 'วัน', help: 'ถ้ามีข้อมูลน้อยกว่านี้จะยังไม่ตรวจ' },
  after_open_min: { label: 'ตรวจหลังเปิดศูนย์ (นาที)', kind: 'int', hint: () => 'นาที', help: 'ตรวจวันละครั้งหลังเวลาเปิดศูนย์' },
};

// Timing / tuning fields most people never touch: folded under "ขั้นสูง ▸" in each rule (the basic threshold stays visible).
const ADVANCED = new Set([
  'grace_s', 'reopen_within_min', 'notify_window_min', 'never_grace_min', // offline rules: flap protection, new-sensor grace
  'clear_delta_c', 'clear_min', 'min_confidence', 'baseline_days', 'window_min', 'min_days', // AC rules: recovery and baseline tuning
]);

const REPEAT_HELP = '0 = แจ้งครั้งเดียว (สูงสุด 10 ครั้ง)';
const NO_REPEAT = 'ไม่ส่งซ้ำ';
const INTERVAL_HELP = 'ระยะห่าง 5–1440 นาที';

// Same scale as the backend estimator (analysis/idw.js confidence(): 1 − d / 6 m).
const CONFIDENCE_RANGE_M = 6;
function maxSensorDistance(v) {
  return Number(((1 - Number(v)) * CONFIDENCE_RANGE_M).toFixed(1));
}

// a seconds value that can be shown as a duration (a typed -5 or abc is shown as "-")
const okSec = (v) => num(v) && Number(v) >= 0;
const durText = (v) => (okSec(v) ? formatDurationExact(Number(v)) : '-');

function num(v) {
  return v !== '' && v != null && !Number.isNaN(Number(v));
}

function checkValue(kind, v, max) {
  if (!num(v)) return 'กรุณากรอกตัวเลข';
  const n = Number(v);
  if (kind === 'int0') return n < 0 ? 'ต้องไม่ติดลบ' : !Number.isInteger(n) ? 'ต้องเป็นจำนวนเต็ม' : n > max ? `ต้องไม่เกิน ${max}` : null;
  if (kind === 'unit') return n < 0 || n > 1 ? 'ต้องอยู่ระหว่าง 0 ถึง 1' : null;
  if (n <= 0) return 'ต้องมากกว่า 0';
  if (kind === 'int' && !Number.isInteger(n)) return 'ต้องเป็นจำนวนเต็ม';
  if (kind === 'pct' && n > 100) return 'ต้องไม่เกิน 100';
  return null;
}

function validate(params, repeatMax, repeatInterval) {
  const e = {};
  for (const [k, v] of Object.entries(params)) {
    const err = checkValue(PARAMS[k]?.kind ?? 'pos', v, PARAMS[k]?.max);
    if (err) e[k] = err;
  }
  if (!e.clear_pct && !e.below_pct && 'clear_pct' in params && Number(params.clear_pct) < Number(params.below_pct)) {
    e.clear_pct = 'ต้องไม่น้อยกว่าค่า “แบตเตอรี่ต่ำกว่า”';
  }
  const rm = Number(repeatMax);
  if (!num(repeatMax) || !Number.isInteger(rm) || rm < 0 || rm > 10) e.repeat_max = 'ใส่จำนวนเต็ม 0–10';
  const ri = Number(repeatInterval);
  // with "no repeat" the interval is not shown, so it is not checked either (the stored value is sent unchanged)
  if (rm !== 0 && (!num(repeatInterval) || !Number.isInteger(ri) || ri < 5 || ri > 1440)) e.repeat_interval_min = 'ใส่จำนวนเต็ม 5–1440 นาที';
  return e;
}

// One-sentence plain-Thai description built from the values currently in the form.
// b8: the temperature rule is not evaluated while the centre is closed (a centre without opening hours counts as always open)
const NBSP = String.fromCharCode(160); // keeps "24 ชม." on one line on a phone
const TEMP_HOURS_NOTE = `ศูนย์ที่ไม่ตั้งเวลาเปิด-ปิด ตรวจตลอด 24${NBSP}ชม.`;

function summarize(key, p, settings) {
  const band = settings?.temp_min != null && settings?.temp_max != null;
  switch (key) {
    case 'temp_out_of_range':
      return band
        ? `ในเวลาเปิดศูนย์ แจ้งเมื่ออุณหภูมิเฉลี่ยรายนาทีต่ำกว่า ${Number(settings.temp_min).toFixed(1)} °C หรือสูงกว่า ${Number(settings.temp_max).toFixed(1)} °C ติดต่อกัน ${p.consecutive_min} นาที`
        : `ในเวลาเปิดศูนย์ แจ้งเมื่ออุณหภูมิเฉลี่ยรายนาทีอยู่นอกเกณฑ์ติดต่อกัน ${p.consecutive_min} นาที`;
    case 'sensor_offline':
      return `แจ้งเมื่อเซนเซอร์ไม่ส่งข้อมูลนานเกิน ${durText(p.after_s)}${neverSentence(p)}${flapSentence(p)}`;
    case 'gateway_offline':
      // two timers, one sentence: silent for after_s = counted as offline; it must then stay offline for grace_s before anyone is told
      return `แจ้งเมื่อ gateway ไม่ส่งข้อมูลเกิน ${durText(p.after_s)} แล้วยังออฟไลน์ต่อเนื่องอีก ${durText(p.grace_s)} (กลับมาก่อนก็ไม่แจ้ง)${totalSentence(p)}${flapSentence(p)}`;
    case 'low_battery':
      return `แจ้งเมื่อแบตเตอรี่เซนเซอร์ต่ำกว่า ${p.below_pct}% และปิดเองเมื่อแบตกลับมาตั้งแต่ ${p.clear_pct}%`;
    case 'ac_zone_hotter':
      return `ในเวลาเปิดศูนย์ แจ้งเมื่อค่าประมาณที่แอร์ตัวหนึ่งร้อนกว่าแอร์ตัวอื่นในห้องตั้งแต่ ${p.delta_c} °C นาน ${p.duration_min} นาที และปิดเองเมื่อต่างน้อยกว่า ${p.clear_delta_c} °C นาน ${p.clear_min} นาที`;
    case 'ac_baseline_dev':
      return `แจ้งเมื่อค่าประมาณที่แอร์ร้อนกว่าค่าปกติของเวลาเดียวกัน (เฉลี่ย ${p.baseline_days} วันก่อนหน้า ±${p.window_min} นาที) ตั้งแต่ ${p.delta_c} °C นาน ${p.duration_min} นาที — เริ่มตรวจเมื่อมีข้อมูลอย่างน้อย ${p.min_days} วัน`;
    case 'ac_slow_cooldown':
      return `ตรวจวันละครั้ง ${p.after_open_min} นาทีหลังเปิดศูนย์: แจ้งเมื่อโซนแอร์ใดยังร้อนกว่า${band ? ` ${Number(settings.temp_max).toFixed(1)} °C` : 'เกณฑ์'} ขณะที่โซนอื่นเย็นแล้ว`;
    default:
      return '';
  }
}

// "เซนเซอร์ที่ยังไม่เคยส่งข้อมูลรอ…" part of the sensor_offline summary (rows from before migration 021 have no such value).
function neverSentence(p) {
  return num(p.never_grace_min) ? ` · เซนเซอร์ที่ยังไม่เคยส่งข้อมูลรอ ${p.never_grace_min} นาทีหลังเพิ่ม` : '';
}

// "รวมประมาณ …" of the gateway summary: the two timers added up
function totalSentence(p) {
  return okSec(p.after_s) && okSec(p.grace_s) ? ` — รวมประมาณ ${formatDurationExact(Number(p.after_s) + Number(p.grace_s))} ก่อนแจ้ง` : '';
}

// "หลุดซ้ำ…" part of the offline rules' summary; empty when both features are off.
function flapSentence(p) {
  const parts = [];
  if (num(p.reopen_within_min) && Number(p.reopen_within_min) > 0) parts.push(`หลุดซ้ำใน ${p.reopen_within_min} นาที = เหตุการณ์เดิม`);
  if (num(p.notify_window_min) && Number(p.notify_window_min) > 0) parts.push(`ส่ง Telegram ไม่เกิน 1 ครั้งต่อ ${p.notify_window_min} นาที`);
  return parts.length ? ` · ${parts.join(' · ')}` : '';
}

function repeatSentence(repeatMax, repeatInterval, notifyTo) {
  if (notifyTo === 'none') return 'ไม่ส่ง Telegram (เปิดเหตุการณ์ในเว็บเท่านั้น)';
  const n = Number(repeatMax);
  if (!num(repeatMax) || n === 0) return 'แจ้ง Telegram ครั้งเดียว';
  return `แจ้ง Telegram ซ้ำอีก ${n} ครั้ง ทุก ${repeatInterval} นาที จนกว่าจะกดแจ้งช่างหรือปิดเหตุการณ์`;
}

// Where a rule's Telegram alerts go (stored by the server in the rule's params; the server also knows each rule's default).
const NOTIFY_TO = [['main', 'กลุ่มหลัก'], ['admin', 'กลุ่มผู้ดูแลระบบ'], ['both', 'ทั้งสองกลุ่ม'], ['none', 'ไม่ส่ง Telegram']];

const toStrings = (rule) => ({
  notifyTo: rule.notify_to ?? 'main',
  params: Object.fromEntries(Object.entries(rule.params).map(([k, v]) => [k, String(v)])),
  repeatMax: String(rule.repeat_max),
  repeatInterval: String(rule.repeat_interval_min),
});

function RuleCard({ rule, settings }) {
  const canEdit = useCanEdit();
  const [saved0, setSaved0] = useState(() => toStrings(rule));
  const [params, setParams] = useState(saved0.params);
  const [repeatMax, setRepeatMax] = useState(saved0.repeatMax);
  const [repeatInterval, setRepeatInterval] = useState(saved0.repeatInterval);
  const [notifyTo, setNotifyTo] = useState(saved0.notifyTo);
  const [enabled, setEnabled] = useState(!!rule.enabled);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [advOpen, setAdvOpen] = useState(false);
  const title = typeTitle(rule.rule_key);
  // the one-line summary follows what is typed, but a value that fails validation (-5, empty) keeps the saved one: never "เกิน - แล้ว…"
  const shown = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, checkValue(PARAMS[k]?.kind ?? 'pos', v, PARAMS[k]?.max) ? saved0.params[k] : v]));
  const shownRepeat = validate({}, repeatMax, repeatInterval);
  const shownMax = shownRepeat.repeat_max ? saved0.repeatMax : repeatMax;
  const shownInterval = shownRepeat.repeat_interval_min ? saved0.repeatInterval : repeatInterval;

  const noRepeat = num(repeatMax) && Number(repeatMax) === 0;

  const dirty =
    notifyTo !== saved0.notifyTo ||
    repeatMax !== saved0.repeatMax ||
    repeatInterval !== saved0.repeatInterval ||
    Object.keys(params).some((k) => params[k] !== saved0.params[k]);

  async function patch(body) {
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/rules/${rule.rule_key}`, { method: 'PATCH', body });
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function toggle(e) {
    const next = e.target.checked;
    setEnabled(next);
    if (await patch({ enabled: next })) toast(next ? `เปิดกฎ “${title}” แล้ว` : `ปิดกฎ “${title}” แล้ว`);
    else setEnabled(!next);
  }

  async function save(e) {
    e.preventDefault();
    const errs = validate(params, repeatMax, repeatInterval);
    setErrors(errs);
    if (Object.keys(errs).length) {
      if (Object.keys(errs).some((k) => ADVANCED.has(k))) setAdvOpen(true); // never leave an error hidden in a folded section
      return;
    }
    const ok = await patch({
      params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, Number(v)])),
      repeat_max: Number(repeatMax),
      repeat_interval_min: Number(repeatInterval),
      // only a CHANGED choice is sent: a rule nobody touched keeps following its default
      ...(notifyTo !== saved0.notifyTo ? { notify_to: notifyTo } : {}),
    });
    if (ok) {
      setSaved0({ params: { ...params }, repeatMax, repeatInterval, notifyTo });
      toast(`บันทึกกฎ “${title}” แล้ว`);
    }
  }

  const field = 'block w-32 rounded-md border border-slate-300 px-2 py-1.5 aria-[invalid=true]:border-red-500';
  const keys = Object.keys(params);
  const basicKeys = keys.filter((k) => !ADVANCED.has(k));
  const advancedKeys = keys.filter((k) => ADVANCED.has(k));
  const paramField = (k) => (
    <Field key={k} label={PARAMS[k]?.label ?? k} hint={PARAMS[k]?.hint(params[k])} srHint={PARAMS[k]?.help} error={errors[k]} className="max-w-[14rem]">
      <input
        type="number"
        step="any"
        min="0"
        value={params[k]}
        disabled={!canEdit}
        onChange={(e) => setParams((p) => ({ ...p, [k]: e.target.value }))}
        className={field}
      />
    </Field>
  );
  return (
    <form
      noValidate
      data-testid="rule-card"
      onSubmit={save}
      className={`bg-white rounded-xl shadow p-4 space-y-3 border-l-4 ${enabled ? 'border-sky-500' : 'border-slate-300'}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-medium">{title}</h2>
          <p data-testid="rule-summary" className="text-sm text-slate-600">
            {summarize(rule.rule_key, shown, settings)} · {repeatSentence(shownMax, shownInterval, notifyTo)}
          </p>
          {rule.rule_key === 'temp_out_of_range' && (
            <p data-testid="rule-hours-note" className="text-xs text-slate-500">{TEMP_HOURS_NOTE}</p>
          )}
        </div>
        <label className={`flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-1 text-sm font-medium ${enabled ? 'bg-green-100 text-green-800' : 'bg-slate-100 text-slate-600'}`}>
          <input type="checkbox" aria-label="เปิดใช้กฎ" checked={enabled} disabled={busy || !canEdit} onChange={toggle} className="h-4 w-4" />
          {enabled ? 'เปิดใช้งาน' : 'ปิดอยู่'}
        </label>
      </div>
      {basicKeys.length > 0 && <div className="flex flex-wrap gap-4">{basicKeys.map(paramField)}</div>}
      {/* the Telegram group sits in the same place on every card: destination, then how often it repeats (no repeats when nothing is sent) */}
      <div data-testid="rule-telegram" className="flex flex-wrap gap-4">
        <Field
          label="ส่งแจ้งเตือนไปที่"
          className="max-w-[14rem]"
          hint={notifyTo === 'none' ? 'ยังเปิดเหตุการณ์ในเว็บตามปกติ' : undefined}
          srHint="เลือกกลุ่ม Telegram ที่จะรับข้อความของกฎนี้ รวมถึงข้อความกลับสู่ปกติและแจ้งช่าง"
        >
          <select disabled={!canEdit} value={notifyTo} onChange={(e) => setNotifyTo(e.target.value)} className="block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 disabled:bg-slate-100 disabled:text-slate-500">
            {NOTIFY_TO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="จำนวนครั้งที่แจ้งซ้ำ" hint={notifyTo === 'none' ? 'ไม่ส่ง Telegram จึงไม่แจ้งซ้ำ' : noRepeat ? NO_REPEAT : 'ครั้ง'} srHint={REPEAT_HELP} error={errors.repeat_max} className="max-w-[14rem]">
          <input type="number" min="0" max="10" disabled={!canEdit || notifyTo === 'none'} value={repeatMax} onChange={(e) => setRepeatMax(e.target.value)} className={field} />
        </Field>
        {!noRepeat && (
          <Field label="ระยะห่างการแจ้งซ้ำ (นาที)" hint="นาที" srHint={INTERVAL_HELP} error={errors.repeat_interval_min} className="max-w-[14rem]">
            <input type="number" min="5" max="1440" disabled={!canEdit || notifyTo === 'none'} value={repeatInterval} onChange={(e) => setRepeatInterval(e.target.value)} className={field} />
          </Field>
        )}
      </div>
      {advancedKeys.length > 0 && (
        <details open={advOpen} onToggle={(e) => setAdvOpen(e.currentTarget.open)} data-testid="rule-advanced" className="border-t border-slate-100 pt-2">
          <summary className="cursor-pointer select-none list-none text-sm font-medium text-slate-700 [&::-webkit-details-marker]:hidden">
            ขั้นสูง <span aria-hidden="true">{advOpen ? '▾' : '▸'}</span>
          </summary>
          <div className="mt-2 flex flex-wrap gap-4">{advancedKeys.map(paramField)}</div>
        </details>
      )}
      {/* same pattern as the centre page: the button never moves; secondary while nothing changed, primary once edited (the result is a toast) */}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className={dirty ? btnPrimary : btnSecondary}>บันทึก</button>
          {dirty && <span className="text-sm text-amber-700">มีการแก้ไขที่ยังไม่บันทึก</span>}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}

// Mirrors backend settings/routes.js (TEMP_BOUNDS): 0–50 °C, max at least 1 °C above min.
const TEMP_BOUNDS = { min: 0, max: 50, minGap: 1 };

function checkThresholds(minV, maxV, covV) {
  const e = {};
  if (!num(String(covV).trim())) e.coverage_min_pct = 'กรุณากรอกตัวเลข';
  else if (Number(covV) < 0 || Number(covV) > 100) e.coverage_min_pct = 'ต้องอยู่ระหว่าง 0 ถึง 100';
  for (const [k, v] of [['temp_min', minV], ['temp_max', maxV]]) {
    const s = String(v).trim();
    if (!num(s)) e[k] = 'กรุณากรอกตัวเลข';
    else if (Number(s) < TEMP_BOUNDS.min || Number(s) > TEMP_BOUNDS.max) e[k] = `ต้องอยู่ระหว่าง ${TEMP_BOUNDS.min} ถึง ${TEMP_BOUNDS.max}`;
  }
  if (!e.temp_min && !e.temp_max && Number(maxV) - Number(minV) < TEMP_BOUNDS.minGap) {
    e.temp_min = `ต้องน้อยกว่าอุณหภูมิสูงสุดอย่างน้อย ${TEMP_BOUNDS.minGap} °C`;
  }
  return e;
}

// The comfort range (settings temp_min / temp_max) that drives the "temperature out of range" rule,
// AC rule C, heatmap colours, statistics and reports. Admin edits; staff only see it.
function ThresholdsCard({ settings, onSaved }) {
  const canEdit = useCanEdit();
  const [minV, setMinV] = useState('');
  const [maxV, setMaxV] = useState('');
  const [covV, setCovV] = useState('');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const loaded = settings?.temp_min != null && settings?.temp_max != null;
  const savedMin = loaded ? String(settings.temp_min) : '';
  const savedMax = loaded ? String(settings.temp_max) : '';
  const savedCov = loaded ? String(settings.coverage_min_pct ?? DEFAULT_COVERAGE_MIN_PCT) : '';
  // (re)load the inputs whenever the saved range changes (first load, or after a successful save). Done while rendering, not in an
  // effect: an effect leaves one frame where the new saved value and the old inputs differ and the card would flash "edited".
  const [seen, setSeen] = useState(null);
  const seenKey = `${savedMin}|${savedMax}|${savedCov}`;
  if (seen !== seenKey) {
    setSeen(seenKey);
    setMinV(savedMin);
    setMaxV(savedMax);
    setCovV(savedCov);
  }
  const dirty = loaded && (minV !== savedMin || maxV !== savedMax || covV !== savedCov);

  async function save(e) {
    e.preventDefault();
    setError(null);
    const errs = checkThresholds(minV, maxV, covV);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const out = await apiFetch('/api/settings/thresholds', { method: 'PUT', body: { temp_min: Number(minV), temp_max: Number(maxV), coverage_min_pct: Number(covV) } });
      onSaved({ temp_min: out.temp_min, temp_max: out.temp_max, coverage_min_pct: out.coverage_min_pct });
      toast('บันทึกเกณฑ์อุณหภูมิแล้ว');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const field = 'block w-32 rounded-md border border-slate-300 px-2 py-1.5 aria-[invalid=true]:border-red-500';
  return (
    <form noValidate data-testid="thresholds-card" onSubmit={save} className="bg-white rounded-xl shadow p-4 space-y-3 border-l-4 border-emerald-500">
      <div>
        <h2 className="font-medium">เกณฑ์อุณหภูมิ (ช่วงที่ถือว่าปกติ)</h2>
        <p className="text-sm text-slate-600">
          {loaded ? <>ปัจจุบัน <strong>{formatRange(settings.temp_min, settings.temp_max)}</strong> — </> : null}
          ใช้กับกฎ “อุณหภูมินอกเกณฑ์”, กฎแอร์ที่ยังร้อนหลังเปิดศูนย์, สีแผนที่ความร้อน, สถิติ และรายงาน
          {canEdit ? ' (มีผลทันทีหลังบันทึก)' : ' (ดูได้อย่างเดียว — การแก้ไขทำได้เฉพาะผู้ดูแลระบบ)'}
        </p>
      </div>
      <div className="flex flex-wrap gap-4">
        <Field label="อุณหภูมิต่ำสุด (°C)" hint="ต่ำกว่านี้ถือว่าเย็นเกินไป" error={errors.temp_min} className="max-w-[14rem]">
          <input type="number" step="any" disabled={!canEdit || !loaded} value={minV} onChange={(e) => setMinV(e.target.value)} className={field} />
        </Field>
        <Field label="อุณหภูมิสูงสุด (°C)" hint={`สูงกว่านี้ถือว่าร้อนเกินไป (0–${TEMP_BOUNDS.max} °C และห่างจากค่าต่ำสุดอย่างน้อย ${TEMP_BOUNDS.minGap} °C)`} error={errors.temp_max} className="max-w-[14rem]">
          <input type="number" step="any" disabled={!canEdit || !loaded} value={maxV} onChange={(e) => setMaxV(e.target.value)} className={field} />
        </Field>
        <Field label="ข้อมูลขั้นต่ำก่อนแสดง % ในเกณฑ์ (%)" hint="ถ้าได้รับข้อมูลน้อยกว่านี้ของช่วงเวลา แดชบอร์ดและรายงาน PDF จะแสดง “ข้อมูลไม่พอ” แทนตัวเลข % (0–100)" error={errors.coverage_min_pct} className="max-w-[18rem]">
          <input type="number" step="any" disabled={!canEdit || !loaded} value={covV} onChange={(e) => setCovV(e.target.value)} className={field} />
        </Field>
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy || !loaded} className={dirty ? btnPrimary : btnSecondary}>บันทึกเกณฑ์อุณหภูมิ</button>
          {dirty && <span className="text-sm text-amber-700">มีการแก้ไขที่ยังไม่บันทึก</span>}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}

export default function RulesPage() {
  const canEdit = useCanEdit();
  const fetched = usePublicSettings();
  const [saved, setSaved] = useState(null);
  const settings = saved ?? fetched; // after a save the new range wins over the one fetched on mount
  const [rules, setRules] = useState(null);
  const [adminChatSet, setAdminChatSet] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    apiFetch('/api/rules')
      .then((d) => { setRules(d.rules ?? []); setAdminChatSet(d.adminChatSet === true); })
      .catch((e) => setError(errorMessage(e)));
  }, []);
  return (
    <div className="space-y-4">
      <PageHeader
        title="กฎแจ้งเตือน"
        description={canEdit ? 'เปิด/ปิดกฎและปรับค่าที่ใช้ตัดสินว่าเมื่อไรจะเปิดเหตุการณ์และส่ง Telegram — สวิตช์มีผลทันที ส่วนตัวเลขต้องกด “บันทึก”' : 'ดูกฎและค่าที่ใช้ตัดสินว่าเมื่อไรจะเปิดเหตุการณ์และส่ง Telegram (ดูได้อย่างเดียว — การแก้ไขทำได้เฉพาะผู้ดูแลระบบ)'}
      />
      <details className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm text-slate-700">
        <summary className="cursor-pointer font-medium">อธิบายค่าที่ตั้งได้ (อ่านครั้งเดียว ใช้กับทุกกฎ)</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li><strong>จำนวนครั้งที่แจ้งซ้ำ</strong> — {REPEAT_HELP}; <strong>ระยะห่างการแจ้งซ้ำ</strong> — {INTERVAL_HELP} (แจ้งซ้ำจนกว่าจะกดแจ้งช่างหรือปิดเหตุการณ์)</li>
          <li><strong>กลับสู่ปกติเมื่อ… / ต้องปกตินาน</strong> — เงื่อนไขที่ระบบใช้ปิดเหตุการณ์เอง เมื่อค่ากลับมาปกติต่อเนื่อง</li>
          <li><strong>ออฟไลน์ต่อเนื่องก่อนแจ้ง / หลุดซ้ำภายใน / ส่ง Telegram ไม่ถี่กว่าทุก</strong> — กันการแจ้งเตือนท่วมเมื่ออุปกรณ์หลุดสลับไปมา: {PARAMS.grace_s.help}; {PARAMS.reopen_within_min.help}; {PARAMS.notify_window_min.help}</li>
          <li><strong>ความใกล้เซนเซอร์ขั้นต่ำ</strong> — {PARAMS.min_confidence.help}</li>
        </ul>
      </details>
      <ThresholdsCard settings={settings} onSaved={setSaved} />
      {/* said ONCE for the whole page (not under every rule): until the admin group is set its messages go to the main group */}
      {rules !== null && !adminChatSet && rules.some((r) => r.notify_to === 'admin' || r.notify_to === 'both') && (
        <Notice tone="info">
          <span data-testid="admin-group-missing">ยังไม่ได้ตั้งกลุ่มผู้ดูแลระบบ — กฎที่เลือก “กลุ่มผู้ดูแลระบบ” จะส่งไปที่กลุ่มหลักแทน (ข้อความไม่หาย)</span>
          {canEdit && <> · <Link to="/admin/telegram" className="underline">ตั้งกลุ่มผู้ดูแลระบบ</Link></>}
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {rules === null && !error && <LoadingState />}
      {(rules ?? []).map((r) => (
        <RuleCard key={r.rule_key} rule={r} settings={settings} />
      ))}
    </div>
  );
}
