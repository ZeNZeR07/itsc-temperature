import { useEffect, useRef, useState } from 'react';

const COARSENESS = { raw: 0, '1m': 1, '1h': 2 };

// While a chart is zoomed into a small span, fetch finer data for just that span.
//   domain      [from, to] of the zoom, or null
//   base        the data already on screen (returned until finer data for the current zoom has arrived — no flicker)
//   bucketFor   (spanMs) => bucket name | null (null = what is loaded is already as fine as it gets: no request)
//   fetchSpan   (from, to, bucket) => Promise<data | null>  (null = nothing finer there, e.g. no raw rows kept for that span:
//               the coarse data stays on screen — never an empty chart)
//   depsKey     anything else the data depends on (sensors, raw/calibrated): fetched data of another key is never reused
// A response that is no longer for the current zoom is ignored. Failures keep the base data (the chart still works).
export function useFinerData({ domain, base, bucketFor, fetchSpan, depsKey, debounceMs = 200 }) {
  const [finer, setFiner] = useState(null); // { depsKey, bucket, from, to, data }
  const [loadingKey, setLoadingKey] = useState(null);
  const fetchRef = useRef(fetchSpan);
  fetchRef.current = fetchSpan;

  const from = domain ? domain[0] : null;
  const to = domain ? domain[1] : null;
  const bucket = domain ? bucketFor(to - from) : null;
  const fits = Boolean(finer) && domain !== null && bucket !== null && finer.depsKey === depsKey
    && finer.from <= from && finer.to >= to && COARSENESS[finer.bucket] <= COARSENESS[bucket];
  const requestKey = domain && bucket && !fits ? `${depsKey}|${bucket}|${from}|${to}` : null;

  useEffect(() => {
    if (requestKey === null) return undefined;
    let cancelled = false;
    setLoadingKey(requestKey);
    const run = () => {
      Promise.resolve(fetchRef.current(from, to, bucket))
        .then((data) => {
          if (cancelled) return;
          setFiner({ depsKey, bucket, from, to, data });
          setLoadingKey(null);
        })
        .catch(() => {
          if (!cancelled) setLoadingKey(null);
        });
    };
    const timer = debounceMs > 0 ? setTimeout(run, debounceMs) : null;
    if (timer === null) run();
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  return { data: fits && finer.data != null ? finer.data : base, loading: requestKey !== null && loadingKey === requestKey };
}
