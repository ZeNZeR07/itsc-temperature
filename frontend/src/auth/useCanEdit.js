import { useAuth } from './AuthContext.jsx';

// Staff see every จัดการ page read-only; only admins get edit / save / add / delete controls.
// The server is the real guard (403 on every write), this just keeps the UI from offering them.
export function useCanEdit() {
  return useAuth().user?.role === 'admin';
}
