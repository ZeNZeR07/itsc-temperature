import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { useSocketStatus } from '../hooks/useSocket.js';
import { roleLabel } from '../lib/format.js';

const MENU = [
  { to: '/', label: 'Dashboard', roles: ['admin', 'staff', 'viewer'], end: true },
  { to: '/floorplan', label: 'ผังห้อง', roles: ['admin', 'staff', 'viewer'] },
  { to: '/incidents', label: 'เหตุการณ์', roles: ['admin', 'staff', 'viewer'] },
  { to: '/history', label: 'ประวัติ', roles: ['admin', 'staff', 'viewer'] },
  { to: '/calibration', label: 'Calibration', roles: ['admin'] },
];

export const ADMIN_MENU = [
  { to: '/admin/devices', label: 'อุปกรณ์' },
  { to: '/admin/rooms', label: 'ห้อง/แอร์' },
  { to: '/admin/users', label: 'ผู้ใช้' },
  { to: '/admin/rules', label: 'กฎแจ้งเตือน' },
  { to: '/admin/telegram', label: 'Telegram' },
  { to: '/admin/system', label: 'สถานะระบบ' },
  { to: '/admin/audit', label: 'Audit log' },
];

const linkClass = ({ isActive }) =>
  `px-3 py-2 rounded-md text-sm ${isActive ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-200'}`;

export default function AppLayout() {
  const { user, logout } = useAuth();
  const { connected } = useSocketStatus();
  const { pathname } = useLocation();
  const isAdmin = user.role === 'admin';
  const onAdminRoute = pathname.startsWith('/admin') || pathname.startsWith('/calibration');

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="bg-white shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center gap-3">
          <span className="font-semibold text-slate-800">ITSC Temperature</span>
          <nav className="flex flex-wrap gap-1" aria-label="เมนูหลัก">
            {MENU.filter((m) => m.roles.includes(user.role)).map((m) => (
              <NavLink key={m.to} to={m.to} end={m.end} className={linkClass}>
                {m.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="flex items-center gap-1" role="status">
              <span className={`inline-block h-2.5 w-2.5 rounded-full ${connected ? 'bg-green-500' : 'bg-red-500'}`} />
              {connected ? 'เชื่อมต่อแล้ว' : 'ขาดการเชื่อมต่อ'}
            </span>
            <span>{user.displayName} ({roleLabel(user.role)})</span>
            <button
              type="button"
              onClick={() => logout().catch(() => {})}
              className="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-50"
            >
              ออกจากระบบ
            </button>
          </div>
        </div>
        {isAdmin && (
          <div className="max-w-7xl mx-auto px-4 pb-2 flex flex-wrap items-center gap-1 border-t border-slate-100 pt-2">
            <span className="text-xs text-slate-500 mr-2">จัดการ</span>
            {ADMIN_MENU.map((m) => (
              <NavLink key={m.to} to={m.to} className={linkClass}>
                {m.label}
              </NavLink>
            ))}
          </div>
        )}
      </header>
      <main className="max-w-7xl mx-auto p-4">
        {!isAdmin && onAdminRoute ? (
          <p className="rounded-md bg-red-50 text-red-700 p-4">ไม่มีสิทธิ์เข้าถึงหน้านี้</p>
        ) : (
          <Outlet />
        )}
      </main>
    </div>
  );
}
