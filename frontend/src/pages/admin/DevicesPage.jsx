import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime, formatTemp } from '../../lib/format.js';

const STATE_LABEL = { unassigned: 'ยังไม่ผูก', active: 'ใช้งาน', disabled: 'ปิดใช้งาน' };

function BindForm({ sensor, rooms, onDone, onCancel }) {
  const [name, setName] = useState(sensor.name ?? '');
  const [roomId, setRoomId] = useState('');
  const [error, setError] = useState(null);

  async function save(e) {
    e.preventDefault();
    if (!roomId) {
      setError('ต้องเลือกห้องก่อนเปิดใช้งานเซนเซอร์');
      return;
    }
    try {
      await apiFetch(`/api/sensors/${sensor.id}`, {
        method: 'PATCH',
        body: { name: name.trim(), roomId: Number(roomId), state: 'active' },
      });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={save} className="mt-2 flex flex-wrap items-end gap-2">
      <label className="text-sm">
        ชื่อเซนเซอร์
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} required className="block rounded border px-2 py-1" />
      </label>
      <label className="text-sm">
        ห้อง
        <select value={roomId} onChange={(e) => setRoomId(e.target.value)} className="block rounded border px-2 py-1">
          <option value="">-- เลือกห้อง --</option>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
      </label>
      <button type="submit" className="rounded bg-sky-600 text-white px-3 py-1">บันทึก</button>
      <button type="button" onClick={onCancel} className="rounded border px-3 py-1">ยกเลิก</button>
      {error && <p role="alert" className="text-sm text-red-600 w-full">{error}</p>}
    </form>
  );
}

export default function DevicesPage() {
  const [sensors, setSensors] = useState([]);
  const [gateways, setGateways] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [latest, setLatest] = useState({});
  const [binding, setBinding] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const [s, g, r, l] = await Promise.all([
        apiFetch('/api/sensors'),
        apiFetch('/api/gateways'),
        apiFetch('/api/rooms'),
        apiFetch('/api/readings/latest'),
      ]);
      setSensors(s.sensors ?? []);
      setGateways(g.gateways ?? []);
      setRooms(r.rooms ?? []);
      setLatest(Object.fromEntries((l.sensors ?? []).map((x) => [x.sensorId, x])));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function patch(id, body) {
    setError(null);
    try {
      await apiFetch(`/api/sensors/${id}`, { method: 'PATCH', body });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const roomName = (id) => rooms.find((r) => r.id === id)?.name ?? '-';
  const unassigned = sensors.filter((s) => s.state === 'unassigned');

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">จัดการอุปกรณ์</h1>
      {error && <p role="alert" className="text-red-600">{error}</p>}

      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-2">เซนเซอร์ใหม่ที่ยังไม่ผูก</h2>
        {unassigned.length === 0 && <p className="text-slate-500">ไม่มีเซนเซอร์ใหม่</p>}
        <ul className="space-y-2">
          {unassigned.map((s) => (
            <li key={s.id} className="border rounded p-2">
              <div className="flex flex-wrap items-center gap-3">
                <code>{s.mac}</code>
                <span>{formatTemp(latest[s.id]?.temp ?? null)}</span>
                <button type="button" onClick={() => setBinding(s.id)} className="rounded border px-2 py-1 text-sm">
                  ตั้งชื่อและผูกห้อง
                </button>
              </div>
              {binding === s.id && (
                <BindForm
                  sensor={s}
                  rooms={rooms}
                  onCancel={() => setBinding(null)}
                  onDone={() => {
                    setBinding(null);
                    load();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="bg-white rounded-xl shadow p-4 overflow-x-auto">
        <h2 className="font-medium mb-2">เซนเซอร์ทั้งหมด</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500">
              <th>ชื่อ</th><th>MAC</th><th>ห้อง</th><th>สถานะ</th><th />
            </tr>
          </thead>
          <tbody>
            {sensors.map((s) => (
              <tr key={s.id} className="border-t">
                <td className="py-1">
                  <input
                    aria-label={`ชื่อ ${s.mac}`}
                    defaultValue={s.name}
                    maxLength={64}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== s.name) patch(s.id, { name: v });
                    }}
                    className="rounded border px-2 py-0.5"
                  />
                </td>
                <td><code>{s.mac}</code></td>
                <td>{roomName(s.room_id)}</td>
                <td>
                  <select
                    aria-label={`สถานะ ${s.mac}`}
                    value={s.state}
                    onChange={(e) => patch(s.id, { state: e.target.value })}
                    className="rounded border px-1 py-0.5"
                  >
                    {Object.entries(STATE_LABEL).map(([v, l]) => (
                      <option key={v} value={v}>{l}</option>
                    ))}
                  </select>
                </td>
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="bg-white rounded-xl shadow p-4 overflow-x-auto">
        <h2 className="font-medium mb-2">Gateway</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500"><th>Topic</th><th>สถานะ</th><th>เห็นล่าสุด</th></tr>
          </thead>
          <tbody>
            {gateways.map((g) => (
              <tr key={g.id} className="border-t">
                <td className="py-1">{g.topic}</td>
                <td className={g.online ? 'text-green-700' : 'text-red-700'}>{g.online ? 'ออนไลน์' : 'ออฟไลน์'}</td>
                <td>{g.last_seen ? formatDateTime(g.last_seen) : 'ไม่มีข้อมูล'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
