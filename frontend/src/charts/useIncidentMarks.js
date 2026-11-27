import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../api.js';
import { typeTitle } from '../lib/incidents.js';

// Incident marks for a chart: the incidents of the shown sensors that were opened between `from` and `to`.
// Uses the normal incident list (same login + role rules as the incidents page); a failure just means no marks.
export function useIncidentMarks({ roomId, sensorIds, from, to }) {
  const [list, setList] = useState([]);
  const idsKey = (sensorIds ?? []).join(',');
  const ok = idsKey !== '' && Number.isFinite(from) && Number.isFinite(to) && to > from;

  useEffect(() => {
    if (!ok) { setList([]); return undefined; }
    let live = true;
    const qs = new URLSearchParams({ from: String(from), to: String(to + 1), limit: '200' }); // `to` of the list is exclusive
    if (roomId != null && roomId !== '') qs.set('roomId', String(roomId));
    apiFetch(`/api/incidents?${qs}`)
      .then((d) => live && setList(d.incidents ?? []))
      .catch(() => live && setList([]));
    return () => { live = false; };
  }, [ok, roomId, from, to, idsKey]);

  return useMemo(() => {
    const shown = new Set((sensorIds ?? []).map(Number));
    return list
      .filter((i) => i.target_kind === 'sensor' && shown.has(Number(i.target_id)))
      .map((i) => ({ id: i.id, at: i.opened_at, title: typeTitle(i.type, i.detail) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, idsKey]);
}
