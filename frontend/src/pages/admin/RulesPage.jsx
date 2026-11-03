import { useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { typeTitle } from '../../lib/incidents.js';

const PARAM_LABEL = {
  consecutive_min: 'จำนวนนาทีติดต่อกัน',
  after_s: 'ไม่มีข้อมูลเกิน (วินาที)',
  below_pct: 'แบตเตอรี่ต่ำกว่า (%)',
  clear_pct: 'กลับสู่ปกติเมื่อแบตตั้งแต่ (%)',
  delta_c: 'ต่างจากเกณฑ์เปรียบเทียบ (°C)',
  duration_min: 'นานอย่างน้อย (นาที)',
  clear_delta_c: 'กลับสู่ปกติเมื่อต่างน้อยกว่า (°C)',
  clear_min: 'ต้องปกตินาน (นาที)',
  min_confidence: 'ความมั่นใจขั้นต่ำ (0–1)',
  baseline_days: 'จำนวนวันย้อนหลังของ baseline',
  window_min: 'ช่วงเวลารอบจุดเทียบ ± (นาที)',
  min_days: 'จำนวนวันขั้นต่ำที่ต้องมีข้อมูล',
  after_open_min: 'ตรวจหลังเปิดศูนย์ (นาที)',
};

const DESCRIPTION = {
  temp_out_of_range: 'แจ้งเมื่อค่าเฉลี่ยรายนาทีของเซนเซอร์อยู่นอกช่วงอุณหภูมิที่กำหนดติดต่อกัน',
  sensor_offline: 'แจ้งเมื่อเซนเซอร์ไม่ส่งข้อมูลนานเกินกำหนด',
  gateway_offline: 'แจ้งเมื่อ gateway ออฟไลน์หรือไม่มีข้อความนานเกินกำหนด',
  low_battery: 'แจ้งเมื่อแบตเตอรี่เซนเซอร์ต่ำ',
  ac_zone_hotter: 'แจ้งเมื่อโซนแอร์ร้อนกว่าแอร์ตัวอื่นในห้อง (ประเมินจากค่าประมาณ)',
  ac_baseline_dev: 'แจ้งเมื่อโซนแอร์ร้อนกว่าค่าปกติของเวลาเดียวกันในช่วงที่ผ่านมา',
  ac_slow_cooldown: 'แจ้งเมื่อห้องเย็นช้าหลังเปิดแอร์',
};

function RuleCard({ rule, onSaved }) {
  const [params, setParams] = useState(() => Object.fromEntries(Object.entries(rule.params).map(([k, v]) => [k, String(v)])));
  const [repeatMax, setRepeatMax] = useState(String(rule.repeat_max));
  const [repeatInterval, setRepeatInterval] = useState(String(rule.repeat_interval_min));
  const [enabled, setEnabled] = useState(!!rule.enabled);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  async function patch(body) {
    setError(null);
    setSaved(false);
    try {
      await apiFetch(`/api/rules/${rule.rule_key}`, { method: 'PATCH', body });
      setSaved(true);
      onSaved?.();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  }

  async function toggle(e) {
    const next = e.target.checked;
    setEnabled(next);
    if (!(await patch({ enabled: next }))) setEnabled(!next);
  }

  function save(e) {
    e.preventDefault();
    patch({
      params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, Number(v)])),
      repeat_max: Number(repeatMax),
      repeat_interval_min: Number(repeatInterval),
    });
  }

  const field = 'block w-28 rounded border px-2 py-1';
  return (
    <form data-testid="rule-card" onSubmit={save} className="bg-white rounded-xl shadow p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">{typeTitle(rule.rule_key)}</h2>
          <p className="text-sm text-slate-500">{DESCRIPTION[rule.rule_key]}</p>
        </div>
        <label className="flex items-center gap-1 text-sm whitespace-nowrap">
          <input type="checkbox" aria-label="เปิดใช้กฎ" checked={enabled} onChange={toggle} />
          {enabled ? 'เปิด' : 'ปิด'}
        </label>
      </div>
      <div className="flex flex-wrap gap-3">
        {Object.keys(params).map((k) => (
          <label key={k} className="text-sm">{PARAM_LABEL[k] ?? k}
            <input type="number" step="any" min="0" value={params[k]} onChange={(e) => setParams((p) => ({ ...p, [k]: e.target.value }))} className={field} />
          </label>
        ))}
        <label className="text-sm">จำนวนครั้งที่แจ้งซ้ำ
          <input type="number" min="0" max="10" value={repeatMax} onChange={(e) => setRepeatMax(e.target.value)} className={field} />
        </label>
        <label className="text-sm">ระยะห่างการแจ้งซ้ำ (นาที)
          <input type="number" min="5" max="1440" value={repeatInterval} onChange={(e) => setRepeatInterval(e.target.value)} className={field} />
        </label>
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" className="rounded bg-sky-600 text-white px-3 py-1">บันทึก</button>
        {saved && <span role="status" className="text-sm text-green-700">บันทึกแล้ว</span>}
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}

export default function RulesPage() {
  const [rules, setRules] = useState([]);
  const [error, setError] = useState(null);
  useEffect(() => {
    apiFetch('/api/rules')
      .then((d) => setRules(d.rules ?? []))
      .catch((e) => setError(errorMessage(e)));
  }, []);
  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">กฎแจ้งเตือน</h1>
      <p className="text-sm text-slate-500">ค่าเริ่มต้นแจ้งครั้งเดียว ตั้งจำนวนครั้งที่แจ้งซ้ำเป็น 0 เพื่อไม่แจ้งซ้ำ</p>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {rules.map((r) => (
        <RuleCard key={r.rule_key} rule={r} />
      ))}
    </div>
  );
}
