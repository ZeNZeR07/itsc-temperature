import { useEffect } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext.jsx';
import { disconnectSocket } from './hooks/useSocket.js';
import AppLayout from './layout/AppLayout.jsx';
import LoginPage from './pages/LoginPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import IncidentsPage from './pages/IncidentsPage.jsx';
import IncidentDetailPage from './pages/IncidentDetailPage.jsx';
import RulesPage from './pages/admin/RulesPage.jsx';
import TelegramPage from './pages/admin/TelegramPage.jsx';
import SystemPage from './pages/admin/SystemPage.jsx';
import GatewaysPage from './pages/admin/GatewaysPage.jsx';
import GatewayDetailPage from './pages/admin/GatewayDetailPage.jsx';
import InstallPage from './pages/admin/InstallPage.jsx';
import AuditPage from './pages/admin/AuditPage.jsx';
import FloorplanPage from './pages/FloorplanPage.jsx';
import HistoryPage from './pages/HistoryPage.jsx';
import SensorsPage from './pages/admin/SensorsPage.jsx';
import SensorDetailPage from './pages/admin/SensorDetailPage.jsx';
import RoomsPage from './pages/admin/RoomsPage.jsx';
import CentrePage from './pages/admin/CentrePage.jsx';
import UsersPage from './pages/admin/UsersPage.jsx';

import { btnPrimary } from './components/buttons.js';

function NotFound() {
  return (
    <div className="space-y-3 py-8 text-center">
      <h1 className="text-xl font-semibold">ไม่พบหน้านี้</h1>
      <p className="text-slate-600">ที่อยู่นี้ไม่มีในระบบ หรือลิงก์อาจพิมพ์ผิด</p>
      <Link to="/" className={`inline-block ${btnPrimary}`}>กลับหน้าภาพรวม</Link>
    </div>
  );
}

// old สอบเทียบ page → เซนเซอร์ (?sensorId= opens that sensor's calibration tab)
export function CalibrationRedirect() {
  const [params] = useSearchParams();
  const id = params.get('sensorId');
  return <Navigate to={id && /^\d+$/.test(id) ? `/admin/sensors/${id}?tab=calibration` : '/admin/sensors'} replace />;
}

function Router() {
  const { user, loading } = useAuth();
  useEffect(() => {
    if (!user) disconnectSocket();
  }, [user]);
  if (loading) return <p className="p-6 text-slate-500">กำลังโหลด...</p>;
  if (!user) return <LoginPage />;
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/incidents" element={<IncidentsPage />} />
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
        <Route path="/admin/rules" element={<RulesPage />} />
        <Route path="/admin/telegram" element={<TelegramPage />} />
        <Route path="/admin/system" element={<SystemPage />} />
        <Route path="/admin/gateways" element={<GatewaysPage />} />
        <Route path="/admin/gateways/install" element={<InstallPage />} />
        <Route path="/admin/gateways/:id" element={<GatewayDetailPage />} />
        <Route path="/admin/audit" element={<AuditPage />} />
        <Route path="/floorplan" element={<FloorplanPage />} />
        <Route path="/history" element={<HistoryPage />} />
        {/* old addresses keep working */}
        <Route path="/calibration" element={<CalibrationRedirect />} />
        <Route path="/admin/devices" element={<Navigate to="/admin/sensors" replace />} />
        <Route path="/admin/sensors" element={<SensorsPage />} />
        <Route path="/admin/sensors/:id" element={<SensorDetailPage />} />
        <Route path="/admin/rooms" element={<RoomsPage />} />
        <Route path="/admin/rooms/:id" element={<CentrePage />} />
        <Route path="/admin/users" element={<UsersPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Router />
      </AuthProvider>
    </BrowserRouter>
  );
}
