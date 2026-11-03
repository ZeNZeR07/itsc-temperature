import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';

function messageFor(err) {
  if (err?.status === 429) return 'พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอสักครู่';
  if (err?.status === 401) return 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';
  return 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง';
}

export default function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (err) {
      setError(messageFor(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
      <form onSubmit={onSubmit} className="w-full max-w-sm bg-white rounded-xl shadow p-8 space-y-4">
        <header>
          <h1 className="text-2xl font-semibold text-slate-800">เข้าสู่ระบบ ITSC</h1>
          <p className="text-sm text-slate-500">Temperature Monitoring</p>
        </header>

        <div>
          <label htmlFor="username" className="block text-sm font-medium text-slate-700 mb-1">ชื่อผู้ใช้</label>
          <input
            id="username"
            autoComplete="username"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div>
          <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1">รหัสผ่าน</label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-600">{error}</p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-md bg-blue-600 text-white py-2 font-medium hover:bg-blue-700 disabled:opacity-60"
        >
          เข้าสู่ระบบ
        </button>
      </form>
    </main>
  );
}
