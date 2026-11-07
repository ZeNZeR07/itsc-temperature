import { useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { typeTitle } from '../../lib/incidents.js';
import { usePublicSettings } from '../../hooks/usePublicSettings.js';
import { formatDuration, formatRange } from '../../lib/format.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import Field from '../../components/Field.jsx';
import { toast } from '../../components/Toast.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';

// kind drives client-side validation, mirroring backend rules/routes.js (RULE_PARAMS).
const PARAMS = {
  consecutive_min: { label: 'จำนวนนาทีติดต่อกัน', kind: 'int', hint: () => 'นาที — ต้องนอกเกณฑ์ติดกันเท่านี้จึงแจ้ง และต้องกลับเข้าเกณฑ์ติดกันเท่านี้จึงปิดเอง' },
  after_s: { label: 'ไม่มีข้อมูลเกิน (วินาที)', kind: 'int', hint: (v) => (num(v) ? `วินาที (= ${formatDuration(Number(v))})` : 'วินาที') },
  below_pct: { label: 'แบตเตอรี่ต่ำกว่า (%)', kind: 'pct', hint: () => '% — แจ้งเมื่อแบตต่ำกว่าค่านี้' },
  clear_pct: { label: 'กลับสู่ปกติเมื่อแบตตั้งแต่ (%)', kind: 'pct', hint: () => '% — ควรสูงกว่าค่าแจ้งเล็กน้อย กันการแจ้งสลับไปมา' },
  delta_c: { label: 'ต่างจากเกณฑ์เปรียบเทียบ (°C)', kind: 'pos', hint: () => '°C — ร้อนกว่าตั้งแต่กี่องศาจึงนับว่าผิดปกติ' },
  duration_min: { label: 'นานอย่างน้อย (นาที)', kind: 'int', hint: () => 'นาที — ต้องร้อนกว่าต่อเนื่องนานเท่านี้จึงแจ้ง' },
  clear_delta_c: { label: 'กลับสู่ปกติเมื่อต่างน้อยกว่า (°C)', kind: 'pos', hint: () => '°C' },
  clear_min: { label: 'ต้องปกตินาน (นาที)', kind: 'int', hint: () => 'นาที — ต้องปกติต่อเนื่องนานเท่านี้จึงปิดเอง' },
  // Internally the estimate's confidence = 1 − (distance to the nearest sensor) / 6 m; shown here as a distance.
  min_confidence: {
    label: 'ความใกล้เซนเซอร์ขั้นต่ำ (0–1)',
    kind: 'unit',
    hint: (v) => `ใช้กฎนี้เฉพาะแอร์ที่อยู่ใกล้เซนเซอร์พอ${num(v) && Number(v) >= 0 && Number(v) <= 1 ? ` — ${v} = มีเซนเซอร์ห่างจากแอร์ไม่เกิน ${maxSensorDistance(v)} ม.` : ''} (ค่ามาก = ต้องใกล้มาก, 0 = ไม่จำกัดระยะ) แอร์ที่ไกลเซนเซอร์เกินไปจะไม่ถูกตรวจ เพราะค่าประมาณไม่น่าเชื่อถือ`,
  },
  baseline_days: { label: 'จำนวนวันย้อนหลังของ baseline', kind: 'int', hint: () => 'วัน — ใช้ค่าเฉลี่ยของวันก่อนหน้าเป็น “ค่าปกติ”' },
  window_min: { label: 'ช่วงเวลารอบจุดเทียบ ± (นาที)', kind: 'int', hint: () => 'นาที — เทียบกับเวลาเดียวกันของวันก่อน ๆ ± ค่านี้' },
  min_days: { label: 'จำนวนวันขั้นต่ำที่ต้องมีข้อมูล', kind: 'int', hint: () => 'วัน — ถ้ามีข้อมูลน้อยกว่านี้จะยังไม่ตรวจ' },
  after_open_min: { label: 'ตรวจหลังเปิดศูนย์ (นาที)', kind: 'int', hint: () => 'นาที — ตรวจวันละครั้งหลังเวลาเปิดศูนย์' },
};

// Same scale as the backend estimator (analysis/idw.js confidence(): 1 − d / 6 m).
const CONFIDENCE_RANGE_M = 6;
function maxSensorDistance(v) {
  return Number(((1 - Number(v)) * CONFIDENCE_RANGE_M).toFixed(1));
}

function num(v) {
  return v !== '' && v != null && !Number.isNaN(Number(v));
}

function checkValue(kind, v) {
  if (!num(v)) return 'กรุณากรอกตัวเลข';
  const n = Number(v);
  if (kind === 'unit') return n < 0 || n > 1 ? 'ต้องอยู่ระหว่าง 0 ถึง 1' : null;
  if (n <= 0) return 'ต้องมากกว่า 0';
  if (kind === 'int' && !Number.isInteger(n)) return 'ต้องเป็นจำนวนเต็ม';
  if (kind === 'pct' && n > 100) return 'ต้องไม่เกิน 100';
  return null;
}

function validate(params, repeatMax, repeatInterval) {
  const e = {};
  for (const [k, v] of Object.entries(params)) {
    const err = checkValue(PARAMS[k]?.kind ?? 'pos', v);
    if (err) e[k] = err;
  }
  if (!e.clear_pct && !e.below_pct && 'clear_pct' in params && Number(params.clear_pct) < Number(params.below_pct)) {
    e.clear_pct = 'ต้องไม่น้อยกว่าค่า “แบตเตอรี่ต่ำกว่า”';
  }
  const rm = Number(repeatMax);
  if (!num(repeatMax) || !Number.isInteger(rm) || rm < 0 || rm > 10) e.repeat_max = 'ใส่จำนวนเต็ม 0–10';
  const ri = Number(repeatInterval);
  if (!num(repeatInterval) || !Number.isInteger(ri) || ri < 5 || ri > 1440) e.repeat_interval_min = 'ใส่จำนวนเต็ม 5–1440 นาที';
  return e;
}

// One-sentence plain-Thai description built from the values currently in the form.
function summarize(key, p, settings) {
  const band = settings?.temp_min != null && settings?.temp_max != null;
  switch (key) {
    case 'temp_out_of_range':
      return band
        ? `แจ้งเมื่ออุณหภูมิเฉลี่ยรายนาทีต่ำกว่า ${Number(settings.temp_min).toFixed(1)} °C หรือสูงกว่า ${Number(settings.temp_max).toFixed(1)} °C ติดต่อกัน ${p.consecutive_min} นาที`
        : `แจ้งเมื่ออุณหภูมิเฉลี่ยรายนาทีอยู่นอกเกณฑ์ติดต่อกัน ${p.consecutive_min} นาที`;
    case 'sensor_offline':
      return `แจ้งเมื่อเซนเซอร์ไม่ส่งข้อมูลนานเกิน ${num(p.after_s) ? formatDuration(Number(p.after_s)) : '-'}`;
    case 'gateway_offline':
      return `แจ้งเมื่อ gateway ออฟไลน์ หรือไม่มีข้อความนานเกิน ${num(p.after_s) ? formatDuration(Number(p.after_s)) : '-'}`;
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

function repeatSentence(repeatMax, repeatInterval) {
  const n = Number(repeatMax);
  if (!num(repeatMax) || n === 0) return 'แจ้ง Telegram ครั้งเดียว';
  return `แจ้ง Telegram ซ้ำอีก ${n} ครั้ง ทุก ${repeatInterval} นาที จนกว่าจะกดแจ้งช่างหรือปิดเหตุการณ์`;
}

const toStrings = (rule) => ({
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
  const [enabled, setEnabled] = useState(!!rule.enabled);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const title = typeTitle(rule.rule_key);

  const dirty =
    repeatMax !== saved0.repeatMax ||
    repeatInterval !== saved0.repeatInterval ||
    Object.keys(params).some((k) => params[k] !== saved0.params[k]);

  async function patch(body) {
    setError(null);
    setSaved(false);
    setBusy(true);
    try {
      await apiFetch(`/api/rules/${rule.rule_key}`, { method: 'PATCH', body });
      setSaved(true);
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
    if (Object.keys(errs).length) return;
    const ok = await patch({
      params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, Number(v)])),
      repeat_max: Number(repeatMax),
      repeat_interval_min: Number(repeatInterval),
    });
    if (ok) {
      setSaved0({ params: { ...params }, repeatMax, repeatInterval });
      toast(`บันทึกกฎ “${title}” แล้ว`);
    }
  }

  const field = 'block w-32 rounded-md border border-slate-300 px-2 py-1.5 aria-[invalid=true]:border-red-500';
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
            {summarize(rule.rule_key, params, settings)} · {repeatSentence(repeatMax, repeatInterval)}
          </p>
        </div>
        <label className={`flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-1 text-sm font-medium ${enabled ? 'bg-green-100 text-green-800' : 'bg-slate-100 text-slate-600'}`}>
          <input type="checkbox" aria-label="เปิดใช้กฎ" checked={enabled} disabled={busy || !canEdit} onChange={toggle} className="h-4 w-4" />
          {enabled ? 'เปิดใช้งาน' : 'ปิดอยู่'}
        </label>
      </div>
      <div className="flex flex-wrap gap-4">
        {Object.keys(params).map((k) => (
          <Field key={k} label={PARAMS[k]?.label ?? k} hint={PARAMS[k]?.hint(params[k])} error={errors[k]} className="max-w-[14rem]">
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
        ))}
        <Field label="จำนวนครั้งที่แจ้งซ้ำ" hint="0 = แจ้งครั้งเดียว (สูงสุด 10)" error={errors.repeat_max} className="max-w-[14rem]">
          <input type="number" min="0" max="10" disabled={!canEdit} value={repeatMax} onChange={(e) => setRepeatMax(e.target.value)} className={field} />
        </Field>
        <Field label="ระยะห่างการแจ้งซ้ำ (นาที)" hint="5–1440 นาที" error={errors.repeat_interval_min} className="max-w-[14rem]">
          <input type="number" min="5" max="1440" disabled={!canEdit} value={repeatInterval} onChange={(e) => setRepeatInterval(e.target.value)} className={field} />
        </Field>
      </div>
      {canEdit && <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className="rounded-md bg-sky-600 text-white px-4 py-1.5 font-medium hover:bg-sky-700 disabled:opacity-50">บันทึก</button>
        {dirty ? (
          <span className="text-sm text-amber-700">มีการแก้ไขที่ยังไม่บันทึก</span>
        ) : (
          saved && <span role="status" className="text-sm text-green-700">บันทึกแล้ว</span>
        )}
      </div>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}

export default function RulesPage() {
  const canEdit = useCanEdit();
  const settings = usePublicSettings();
  const [rules, setRules] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    apiFetch('/api/rules')
      .then((d) => setRules(d.rules ?? []))
      .catch((e) => setError(errorMessage(e)));
  }, []);
  const band = settings?.temp_min != null && settings?.temp_max != null;
  return (
    <div className="space-y-4">
      <PageHeader
        title="กฎแจ้งเตือน"
        description={canEdit ? 'เปิด/ปิดกฎและปรับค่าที่ใช้ตัดสินว่าเมื่อไรจะเปิดเหตุการณ์และส่ง Telegram — สวิตช์มีผลทันที ส่วนตัวเลขต้องกด “บันทึก”' : 'ดูกฎและค่าที่ใช้ตัดสินว่าเมื่อไรจะเปิดเหตุการณ์และส่ง Telegram (ดูได้อย่างเดียว — การแก้ไขทำได้เฉพาะผู้ดูแลระบบ)'}
      />
      {band && (
        <Notice tone="info">
          เกณฑ์อุณหภูมิปัจจุบัน <strong>{formatRange(settings.temp_min, settings.temp_max)}</strong> — เก็บในฐานข้อมูลระบบ ยังแก้จากหน้าเว็บไม่ได้ ถ้าต้องการเปลี่ยนให้ติดต่อผู้ดูแลเซิร์ฟเวอร์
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
