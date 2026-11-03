import { AuthProvider, useAuth } from './auth/AuthContext.jsx';
import LoginPage from './pages/LoginPage.jsx';
import HomePage from './pages/HomePage.jsx';

function Router() {
  const { user, loading } = useAuth();
  if (loading) return <p className="p-6 text-slate-500">กำลังโหลด...</p>;
  return user ? <HomePage /> : <LoginPage />;
}

export default function App() {
  return (
    <AuthProvider>
      <Router />
    </AuthProvider>
  );
}
