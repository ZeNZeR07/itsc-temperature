import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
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
import AuditPage from './pages/admin/AuditPage.jsx';
import FloorplanPage from './pages/FloorplanPage.jsx';
import HistoryPage from './pages/HistoryPage.jsx';
import CalibrationPage from './pages/CalibrationPage.jsx';
import RoomsPage from './pages/admin/RoomsPage.jsx';
import CentrePage from './pages/admin/CentrePage.jsx';
import UsersPage from './pages/admin/UsersPage.jsx';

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
        <Route path="/admin/audit" element={<AuditPage />} />
        <Route path="/floorplan" element={<FloorplanPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/calibration" element={<CalibrationPage />} />
        {/* sensor settings moved into each centre (ตั้งค่าศูนย์); keep the old address working */}
        <Route path="/admin/devices" element={<Navigate to="/admin/rooms" replace />} />
        <Route path="/admin/rooms" element={<RoomsPage />} />
        <Route path="/admin/rooms/:id" element={<CentrePage />} />
        <Route path="/admin/users" element={<UsersPage />} />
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
