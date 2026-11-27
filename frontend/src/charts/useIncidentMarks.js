import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../api.js';
import { typeTitle } from '../lib/incidents.js';

const PAGE = 200; // the API's maximum
const MAX_PAGES = 10; // 2000 incidents in one chart range is far more than a person can read anyway

// Incident marks for a chart: the incidents of the shown sensors that were opened between `from` and `to`.
// Uses the normal incident list (same login + role rules as the incidents page), read page by page (newest first, `before` =
// the oldest opened_at seen) so a long range never silently loses the old incidents; a failure just means no marks.
export function useIncidentMarks({ roomId, sensorIds, from, to }) {
  const [list, setList] = useState([]);
  const idsKey = (sensorIds ?? []).join(',');
  const ok = idsKey !== '' && Number.isFinite(from) && Number.isFinite(to) && to > from;

  useEffect(() => {
    if (!ok) { setList([]); return undefined; }
    let live = true;
    const base = new URLSearchParams({ from: String(from), to: String(to + 1), limit: String(PAGE) }); // `to` of the list is exclusive
    if (roomId != null && roomId !== '') base.set('roomId', String(roomId));
    (async () => {
      const all = [];
      let before = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const qs = new URLSearchParams(base);
        if (before !== null) qs.set('before', String(before));
        const d = await apiFetch(`/api/incidents?${qs}`);
        const got = d.incidents ?? [];
        all.push(...got);
        if (got.length < PAGE) break;
        const oldest = got[got.length - 1].opened_at;
        if (before !== null && oldest >= before) break; // no progress (many incidents in the same millisecond): stop, never loop
        before = oldest;
      }
      return all;
    })()
      .then((all) => live && setList(all))
      .catch(() => live && setList([]));
    return () => { live = false; };
  }, [ok, roomId, from, to, idsKey]);

  return useMemo(() => {
    const shown = new Set((sensorIds ?? []).map(Number));
    return list
      .filter((i) => i.target_kind === 'sensor' && shown.has(Number(i.target_id)))
      .map((i) => ({ id: i.id, at: i.opened_at, title: typeTitle(i.type, i.detail), sensorName: i.target?.name ?? null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, idsKey]);
}
