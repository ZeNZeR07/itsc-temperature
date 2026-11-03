import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/format.js';

const PAGE = 100;

export default function AuditPage() {
  const [rows, setRows] = useState([]);
  const [more, setMore] = useState(true);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (before) => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ limit: String(PAGE) });
      if (before !== undefined) q.set('before', String(before));
      const d = await apiFetch(`/api/audit?${q}`);
      const got = d.entries ?? [];
      setRows((prev) => (before === undefined ? got : [...prev, ...got]));
      setMore(got.length === PAGE);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Audit log</h1>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <section className="bg-white rounded-xl shadow p-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500"><th>เวลา</th><th>ผู้ใช้</th><th>IP</th><th>การกระทำ</th><th>รายละเอียด</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t align-top">
                <td className="py-1 whitespace-nowrap">{formatDateTime(r.at)}</td>
                <td>{r.user_id ?? 'ระบบ'}</td>
                <td>{r.ip ?? '-'}</td>
                <td><code>{r.action}</code></td>
                <td className="break-all text-slate-600">{r.detail ? JSON.stringify(r.detail) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {more && (
          <button type="button" disabled={loading} onClick={() => load(rows.at(-1)?.id)} className="mt-3 rounded border px-3 py-1 disabled:opacity-50">
            โหลดเพิ่ม
          </button>
        )}
      </section>
    </div>
  );
}
