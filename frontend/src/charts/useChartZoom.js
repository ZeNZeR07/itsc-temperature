import { useCallback, useState } from 'react';
import { MIN_SPAN_MS, clampDomain } from './zoom.js';

// Zoom state of one chart. `full` = [from, to] of all the data; `resetKey` = anything that makes the old zoom meaningless
// (date range, sensors, centre): when it changes the zoom is dropped in the same render, so the new data is never drawn
// through the old window. domain = the zoomed window or null; view = what the axis shows right now.
export function useChartZoom({ full, resetKey }) {
  const [state, setState] = useState({ key: resetKey, domain: null });
  let domain = state.domain;
  if (state.key !== resetKey) {
    setState({ key: resetKey, domain: null });
    domain = null;
  }
  const f0 = full?.[0];
  const f1 = full?.[1];
  const canZoom = Number.isFinite(f0) && Number.isFinite(f1) && f1 - f0 >= MIN_SPAN_MS;
  const zoomTo = useCallback((a, b) => {
    setState((s) => ({ ...s, domain: clampDomain([a, b], [f0, f1]) }));
  }, [f0, f1]);
  const reset = useCallback(() => setState((s) => (s.domain === null ? s : { ...s, domain: null })), []);
  return { domain, zoomed: domain !== null, view: domain ?? full ?? null, full: full ?? null, canZoom, zoomTo, reset };
}
