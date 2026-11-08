import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { roleLabel } from '../../lib/format.js';
import { btnPrimary, btnRow } from '../../components/buttons.js';
import PageHeader from '../../components/PageHeader.jsx';
import RowMenu from '../../components/RowMenu.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import Field, { inputClass } from '../../components/Field.jsx';
import { ConfirmDialog, useConfirm } from '../../components/ConfirmDialog.jsx';
import { toast } from '../../components/Toast.jsx';

const ROLES = ['admin', 'staff', 'viewer'];
const ROLE_HELP = {
  admin: 'ทำได้ทุกอย่าง รวมถึงจัดการอุปกรณ์ กฎ และผู้ใช้',
  staff: 'ดูข้อมูล ส่งออกรายงาน CSV/PDF และกดแจ้งช่าง/ซ่อมแล้ว',
  viewer: 'ดูข้อมูลและส่งออกรายงาน CSV/PDF',
};
const MIN_PASSWORD = 10;
const PASSWORD_SHORT = `รหัสผ่านต้องมีอย่างน้อย ${MIN_PASSWORD} ตัวอักษร`;
const USERNAME_RE = /^[a-z0-9._-]+$/;
const EMPTY_FORM = { username: '', displayName: '', password: '', role: 'viewer' };

function validateNewUser(f) {
  const e = {};
  if (f.username.length < 3 || f.username.length > 32) e.username = 'ชื่อผู้ใช้ต้องยาว 3–32 ตัวอักษร';
  else if (!USERNAME_RE.test(f.username)) e.username = 'ใช้ได้เฉพาะ a-z ตัวพิมพ์เล็ก ตัวเลข และ . _ - (ห้ามเว้นวรรค)';
  if (!f.displayName.trim()) e.displayName = 'กรุณากรอกชื่อที่แสดง';
  if (f.password.length < MIN_PASSWORD) e.password = PASSWORD_SHORT;
  return e;
}

function ResetPasswordDialog({ user, onDone, onCancel }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  async function save() {
    const e = {};
    if (pw.length < MIN_PASSWORD) e.pw = PASSWORD_SHORT;
    else if (pw !== pw2) e.pw2 = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await apiFetch(`/api/users/${user.id}`, { method: 'PATCH', body: { password: pw } });
      toast(`เปลี่ยนรหัสผ่านของ ${user.username} แล้ว`);
      onDone();
    } catch (err) {
      setErrors({ pw: errorMessage(err) });
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title={`รีเซ็ตรหัสผ่านของ ${user.username}`}
      message="แจ้งรหัสใหม่ให้ผู้ใช้ทราบ และแนะนำให้เปลี่ยนเองภายหลัง"
      confirmLabel="บันทึกรหัสผ่าน"
      tone="primary"
      busy={busy}
      autoFocusConfirm={false}
      onConfirm={save}
      onCancel={onCancel}
    >
      <form
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="รหัสผ่านใหม่" hint={`อย่างน้อย ${MIN_PASSWORD} ตัวอักษร`} error={errors.pw}>
          {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
          <input type="password" autoFocus autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} className={inputClass} />
        </Field>
        <Field label="ยืนยันรหัสผ่านใหม่" error={errors.pw2}>
          <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} className={inputClass} />
        </Field>
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </ConfirmDialog>
  );
}

export default function UsersPage() {
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [resetting, setResetting] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));

  const load = useCallback(
    () => apiFetch('/api/users').then((d) => setUsers(d.users ?? [])).catch((e) => setError(errorMessage(e))),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function patch(id, body, done) {
    setError(null);
    try {
      await apiFetch(`/api/users/${id}`, { method: 'PATCH', body });
      toast(done);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function toggleActive(u) {
    if (u.active) {
      const ok = await confirm({
        title: `ปิดบัญชี ${u.username}?`,
        message: `${u.displayName} (${u.username}) จะเข้าสู่ระบบไม่ได้จนกว่าจะเปิดบัญชีอีกครั้ง ประวัติการใช้งานยังเก็บไว้`,
        confirmLabel: 'ปิดบัญชี',
      });
      if (!ok) return;
    }
    patch(u.id, { active: !u.active }, u.active ? `ปิดบัญชี ${u.username} แล้ว` : `เปิดบัญชี ${u.username} แล้ว`);
  }

  async function changeRole(u, role) {
    const ok = await confirm({
      title: `เปลี่ยนสิทธิ์ของ ${u.username}?`,
      message: `จาก “${roleLabel(u.role)}” เป็น “${roleLabel(role)}” — ${ROLE_HELP[role]}`,
      confirmLabel: 'เปลี่ยนสิทธิ์',
      tone: 'primary',
    });
    if (!ok) return;
    patch(u.id, { role }, `เปลี่ยนสิทธิ์ของ ${u.username} เป็น ${roleLabel(role)} แล้ว`);
  }

  async function create(e) {
    e.preventDefault();
    setFormError(null);
    const errs = validateNewUser(form);
    setFormErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      await apiFetch('/api/users', { method: 'POST', body: form });
      toast(`เพิ่มผู้ใช้ ${form.username} แล้ว`);
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      if (err?.body?.error === 'username_taken') setFormErrors({ username: errorMessage(err) });
      else setFormError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="ผู้ใช้" description="เพิ่มผู้ใช้ เปลี่ยนสิทธิ์ ปิดบัญชี หรือรีเซ็ตรหัสผ่าน" />
      {error && <Notice tone="error">{error}</Notice>}

      <section className="bg-white rounded-xl shadow p-4">
        {users === null ? (
          !error && <LoadingState />
        ) : (
          <table className="data-table table-stack">
            <thead>
              <tr><th>ชื่อผู้ใช้</th><th>ชื่อที่แสดง</th><th>สิทธิ์</th><th>สถานะ</th><th><span className="sr-only">การจัดการ</span></th></tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.active ? undefined : 'text-slate-500'}>
                  <td data-label="ชื่อผู้ใช้" className="font-medium">{u.username}</td>
                  <td data-label="ชื่อที่แสดง">{u.displayName}</td>
                  <td data-label="สิทธิ์">
                    <select
                      aria-label={`สิทธิ์ ${u.username}`}
                      value={u.role}
                      onChange={(e) => changeRole(u, e.target.value)}
                      className="min-w-[9.5rem] rounded-md border border-slate-300 bg-white py-1 pl-2 pr-7 text-sm"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>{roleLabel(r)}</option>
                      ))}
                    </select>
                  </td>
                  <td data-label="สถานะ">
                    <StatusBadge tone={u.active ? 'ok' : 'neutral'}>{u.active ? 'ใช้งาน' : 'ปิดบัญชีแล้ว'}</StatusBadge>
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {!u.active && <button type="button" onClick={() => toggleActive(u)} className={btnRow}>เปิดบัญชี</button>}
                      <button type="button" onClick={() => setResetting(u)} className={btnRow}>รีเซ็ตรหัส</button>
                      {u.active && <RowMenu label={`เมนูเพิ่มเติม ${u.username}`} items={[{ label: 'ปิดบัญชี', danger: true, onClick: () => toggleActive(u) }]} />}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-3">เพิ่มผู้ใช้</h2>
        <form noValidate onSubmit={create} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-start">
          <Field label="ชื่อผู้ใช้" hint="3–32 ตัว: a-z ตัวพิมพ์เล็ก ตัวเลข . _ -" error={formErrors.username}>
            <input value={form.username} onChange={set('username')} maxLength={32} autoComplete="off" className={inputClass} />
          </Field>
          <Field label="ชื่อที่แสดง" hint="เช่น ชื่อ-นามสกุล" error={formErrors.displayName}>
            <input value={form.displayName} onChange={set('displayName')} maxLength={100} className={inputClass} />
          </Field>
          <Field label="รหัสผ่าน" hint={`อย่างน้อย ${MIN_PASSWORD} ตัวอักษร`} error={formErrors.password}>
            <input type="password" value={form.password} onChange={set('password')} autoComplete="new-password" className={inputClass} />
          </Field>
          <Field label="สิทธิ์" hint={ROLE_HELP[form.role]}>
            <select value={form.role} onChange={set('role')} className={inputClass}>
              {ROLES.map((r) => (
                <option key={r} value={r}>{roleLabel(r)}</option>
              ))}
            </select>
          </Field>
          <div className="sm:col-span-2 lg:col-span-4">
            <button type="submit" className={btnPrimary}>เพิ่มผู้ใช้</button>
          </div>
        </form>
        {formError && <p role="alert" className="text-sm text-red-600 mt-2">{formError}</p>}
      </section>

      {confirmDialog}
      {resetting && (
        <ResetPasswordDialog
          user={resetting}
          onCancel={() => setResetting(null)}
          onDone={() => {
            setResetting(null);
            load();
          }}
        />
      )}
    </div>
  );
}
