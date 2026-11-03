import { useAuth } from '../auth/AuthContext.jsx';

const ROLE_LABEL = { admin: 'admin', staff: 'เจ้าหน้าที่', viewer: 'ผู้เข้าชม' };

export default function HomePage() {
  const { user, logout } = useAuth();
  return (
    <main className="min-h-screen bg-slate-100 p-6">
      <div className="max-w-2xl mx-auto bg-white rounded-xl shadow p-6 space-y-3">
        <h1 className="text-xl font-semibold text-slate-800">สวัสดี, {user.displayName}</h1>
        <p className="text-slate-600">สิทธิ์: {ROLE_LABEL[user.role] ?? user.role}</p>
        {user.role === 'admin' && (
          <span className="inline-block rounded-full bg-amber-100 text-amber-800 text-sm px-3 py-1">จัดการผู้ใช้</span>
        )}
        <div>
          <button
            type="button"
            onClick={() => logout().catch(() => {})}
            className="rounded-md border border-slate-300 px-4 py-2 text-slate-700 hover:bg-slate-50"
          >
            ออกจากระบบ
          </button>
        </div>
      </div>
    </main>
  );
}
