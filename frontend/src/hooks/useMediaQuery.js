import { useEffect, useState } from 'react';

export const NARROW_QUERY = '(max-width: 640px)';
export const COARSE_QUERY = '(pointer: coarse)';

const read = (query) => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false);

// Live result of a CSS media query; false where matchMedia does not exist (jsdom, old browsers).
export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => read(query));
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [query]);
  return matches;
}
