import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { useSocketStatus } from '../hooks/useSocket.js';
import { plainName, roleLabel } from '../lib/format.js';
import StatusBadge from '../components/StatusBadge.jsx';
import { btnPrimary } from '../components/buttons.js';
import { Toaster } from '../components/Toast.jsx';

const MENU = [
  { to: '/', label: 'ภาพรวม', end: true },
  { to: '/floorplan', label: 'ผังห้อง' },
  { to: '/incidents', label: 'เหตุการณ์' },
  { to: '/history', label: 'ประวัติ' },
];

// จัดการ pages, grouped by what the admin is trying to do. Staff see them read-only; items marked adminOnly
// (ผู้ใช้, Telegram) are hidden from staff and forbidden if typed in the address bar.
export const ADMIN_GROUPS = [
  {
    label: 'ศูนย์และเซนเซอร์',
    items: [
      { to: '/admin/rooms', label: 'ตั้งค่าศูนย์' },
      { to: '/admin/sensors', label: 'เซนเซอร์' },
    ],
  },
  {
    label: 'การแจ้งเตือน',
    items: [
      { to: '/admin/rules', label: 'กฎแจ้งเตือน' },
      { to: '/admin/telegram', label: 'Telegram', adminOnly: true },
    ],
  },
  {
    label: 'ระบบ',
    items: [
      { to: '/admin/users', label: 'ผู้ใช้', adminOnly: true },
      { to: '/admin/system', label: 'สถานะระบบ' },
      { to: '/admin/gateways', label: 'Gateway' },
      { to: '/admin/audit', label: 'บันทึกการใช้งาน' },
    ],
  },
];

const ADMIN_ONLY_PATHS = ADMIN_GROUPS.flatMap((g) => g.items).filter((i) => i.adminOnly).map((i) => i.to);

const linkClass = ({ isActive }) =>
  `block rounded-md px-3 py-2 text-sm whitespace-nowrap ${
    isActive ? 'bg-sky-600 text-white font-medium' : 'text-slate-700 hover:bg-slate-100'
  }`;

export default function AppLayout() {
  const { user, logout } = useAuth();
  const { connected } = useSocketStatus();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false); // phone only: the long จัดการ list stays folded until asked (P20)
  const isAdmin = user.role === 'admin';
  const canManage = isAdmin || user.role === 'staff'; // staff: read-only pages
  const onAdminRoute = pathname.startsWith('/admin') || pathname.startsWith('/calibration');

  // /admin/gateways/install and /admin/gateways/:id (flash, remote settings) are admin only; the list itself is read-only for staff
  const adminOnlySub = pathname.startsWith('/admin/gateways/');
  const forbidden = onAdminRoute && (!canManage || (!isAdmin && (adminOnlySub || ADMIN_ONLY_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)))));

  useEffect(() => {
    setMenuOpen(false);
    setManageOpen(false);
  }, [pathname]);

  // On small screens the menus are collapsed behind the "เมนู" button; from md up they are always shown.
  const collapsible = menuOpen ? 'flex' : 'hidden md:flex';

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="bg-white shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="font-semibold text-slate-800 mr-2">ITSC Temperature</span>
          <span className="flex items-center gap-1 text-sm md:order-last" role="status">
            <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${connected ? 'bg-green-500' : 'bg-red-500'}`} />
            {connected ? 'เชื่อมต่อแล้ว' : 'ขาดการเชื่อมต่อ'}
          </span>
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="app-menus"
            onClick={() => setMenuOpen((o) => !o)}
            className="ml-auto md:hidden rounded-md border border-slate-300 px-3 py-1 text-sm"
          >
            เมนู
          </button>
          <div id="app-menus" className={`${collapsible} w-full md:w-auto md:flex-1 flex-col md:flex-row md:items-center gap-2`}>
            <nav className="flex flex-col md:flex-row gap-1" aria-label="เมนูหลัก">
              {MENU.map((m) => (
                <NavLink key={m.to} to={m.to} end={m.end} className={linkClass}>
                  {m.label}
                </NavLink>
              ))}
            </nav>
            <div className="md:ml-auto flex flex-wrap items-center gap-3 text-sm border-t md:border-0 pt-2 md:pt-0">
              <span className="inline-flex items-center gap-1.5">
                <span>{plainName(user.displayName)}</span>
                <StatusBadge tone="info" data-testid="role-badge">{roleLabel(user.role)}</StatusBadge>
              </span>
              <button
                type="button"
                onClick={() => logout().catch(() => {})}
                className="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-50"
              >
                ออกจากระบบ
              </button>
            </div>
          </div>
        </div>
        {canManage && (
          <nav
            aria-label="เมนูจัดการ"
            className={`${collapsible} max-w-7xl mx-auto px-4 pb-2 pt-2 border-t border-slate-100 flex-col md:flex-row md:flex-wrap md:items-center gap-x-4 gap-y-1`}
          >
            <span className="hidden md:inline text-xs font-semibold text-slate-500">จัดการ</span>
            <button
              type="button"
              aria-expanded={manageOpen}
              aria-controls="manage-groups"
              onClick={() => setManageOpen((o) => !o)}
              className="md:hidden flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              <span>จัดการ</span>
              <span aria-hidden="true" className="text-slate-500">{manageOpen ? '▾' : '▸'}</span>
            </button>
            <div id="manage-groups" className={`${manageOpen ? 'flex' : 'hidden'} md:contents flex-col gap-1`}>
              {ADMIN_GROUPS.map((g) => ({ ...g, items: g.items.filter((m) => isAdmin || !m.adminOnly) })).map((g) => (
                <div key={g.label} role="group" aria-label={g.label} className="flex flex-col md:flex-row md:items-center gap-1 md:border-l md:border-slate-200 md:pl-3">
                  <span aria-hidden="true" className="text-xs text-slate-400 md:mr-1">{g.label}</span>
                  {g.items.map((m) => (
                    <NavLink key={m.to} to={m.to} className={linkClass}>
                      {m.label}
                    </NavLink>
                  ))}
                </div>
              ))}
            </div>
          </nav>
        )}
      </header>
      <main className="max-w-7xl mx-auto p-4 space-y-4">
        {forbidden ? (
          <div className="space-y-3 py-8 text-center">
            <p role="alert" className="text-xl font-semibold text-red-700">ไม่มีสิทธิ์เข้าถึงหน้านี้</p>
            <p className="text-slate-600">{canManage ? 'หน้านี้สำหรับผู้ดูแลระบบเท่านั้น' : 'หน้านี้สำหรับเจ้าหน้าที่และผู้ดูแลระบบ'}</p>
            <Link to="/" className={`inline-block ${btnPrimary}`}>กลับหน้าภาพรวม</Link>
          </div>
        ) : (
          <Outlet />
        )}
      </main>
      <Toaster />
    </div>
  );
}
