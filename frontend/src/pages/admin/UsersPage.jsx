import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { roleLabel } from '../../lib/format.js';

const ROLES = ['admin', 'staff', 'viewer'];

export default function UsersPage() {
  const [users, setUsers] = useState([]);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ username: '', displayName: '', password: '', role: 'viewer' });
  const [formError, setFormError] = useState(null);
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));

  const load = useCallback(
    () => apiFetch('/api/users').then((d) => setUsers(d.users ?? [])).catch((e) => setError(errorMessage(e))),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function patch(id, body) {
    setError(null);
    try {
      await apiFetch(`/api/users/${id}`, { method: 'PATCH', body });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function resetPassword(u) {
    const pw = window.prompt(`รหัสผ่านใหม่ของ ${u.username} (อย่างน้อย 10 ตัวอักษร)`);
    if (!pw) return;
    if (pw.length < 10) {
      setError('รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร');
      return;
    }
    patch(u.id, { password: pw });
  }

  async function create(e) {
    e.preventDefault();
    setFormError(null);
    if (form.password.length < 10) {
      setFormError('รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร');
      return;
    }
    try {
      await apiFetch('/api/users', { method: 'POST', body: form });
      setForm({ username: '', displayName: '', password: '', role: 'viewer' });
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">จัดการผู้ใช้</h1>
      {error && <p role="alert" className="text-red-600">{error}</p>}

      <section className="bg-white rounded-xl shadow p-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500"><th>ชื่อผู้ใช้</th><th>ชื่อที่แสดง</th><th>สิทธิ์</th><th>สถานะ</th><th /></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-t">
                <td className="py-1">{u.username}</td>
                <td>{u.displayName}</td>
                <td>
                  <select
                    aria-label={`สิทธิ์ ${u.username}`}
                    value={u.role}
                    onChange={(e) => patch(u.id, { role: e.target.value })}
                    className="rounded border px-1 py-0.5"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>{roleLabel(r)}</option>
                    ))}
                  </select>
                </td>
                <td>{u.active ? 'ใช้งาน' : 'ปิดบัญชีแล้ว'}</td>
                <td className="space-x-2">
                  <button type="button" onClick={() => patch(u.id, { active: !u.active })} className="rounded border px-2 py-0.5">
                    {u.active ? 'ปิดบัญชี' : 'เปิดบัญชี'}
                  </button>
                  <button type="button" onClick={() => resetPassword(u)} className="rounded border px-2 py-0.5">รีเซ็ตรหัส</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-2">เพิ่มผู้ใช้</h2>
        <form onSubmit={create} className="flex flex-wrap items-end gap-2">
          <label className="text-sm">ชื่อผู้ใช้
            <input value={form.username} onChange={set('username')} required minLength={3} maxLength={32} pattern="[a-z0-9._-]+" className="block rounded border px-2 py-1" />
          </label>
          <label className="text-sm">ชื่อที่แสดง
            <input value={form.displayName} onChange={set('displayName')} required maxLength={100} className="block rounded border px-2 py-1" />
          </label>
          <label className="text-sm">รหัสผ่าน
            <input type="password" value={form.password} onChange={set('password')} required className="block rounded border px-2 py-1" />
          </label>
          <label className="text-sm">สิทธิ์
            <select value={form.role} onChange={set('role')} className="block rounded border px-2 py-1">
              {ROLES.map((r) => (
                <option key={r} value={r}>{roleLabel(r)}</option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded bg-sky-600 text-white px-3 py-1">เพิ่มผู้ใช้</button>
        </form>
        {formError && <p role="alert" className="text-sm text-red-600 mt-1">{formError}</p>}
      </section>
    </div>
  );
}
