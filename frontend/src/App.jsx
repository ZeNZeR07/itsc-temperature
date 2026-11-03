import { useEffect } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext.jsx';
import { disconnectSocket } from './hooks/useSocket.js';
import AppLayout from './layout/AppLayout.jsx';
import LoginPage from './pages/LoginPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import HistoryPage from './pages/HistoryPage.jsx';
import CalibrationPage from './pages/CalibrationPage.jsx';
import DevicesPage from './pages/admin/DevicesPage.jsx';
import RoomsPage from './pages/admin/RoomsPage.jsx';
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
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/calibration" element={<CalibrationPage />} />
        <Route path="/admin/devices" element={<DevicesPage />} />
        <Route path="/admin/rooms" element={<RoomsPage />} />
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
