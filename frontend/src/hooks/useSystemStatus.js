import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api.js';
import { errorMessage } from '../lib/errors.js';
import { useSocket } from './useSocket.js';

// Loads /api/system/status, refreshes it every 30 s and when a gateway goes online / offline.
export function useSystemStatus() {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [loadedAt, setLoadedAt] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setBusy(true);
    return apiFetch('/api/system/status')
      .then((d) => {
        setS(d);
        setError(null);
        setLoadedAt(Date.now());
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  }, []);
  useSocket('gateway:status', load);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  return { s, error, loadedAt, busy, load };
}
