import { useEffect, useState } from 'react';
import { apiFetch } from '../api.js';

// Thresholds come from the server (spec §4.5); never hardcode 18/26 in the UI.
export function usePublicSettings() {
  const [settings, setSettings] = useState(null);
  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/settings/public')
      .then((s) => !cancelled && setSettings(s))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return settings;
}
