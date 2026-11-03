import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';

const FALLBACK_AFTER_MS = 10_000;

let socket = null;
let state = { connected: false, fallbackPolling: false };
const listeners = new Set();
let fallbackTimer = null;

function setState(patch) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function getSocket() {
  if (!socket) {
    socket = io({ withCredentials: true, transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
      setState({ connected: true, fallbackPolling: false });
    });
    socket.on('disconnect', () => {
      setState({ connected: false });
      if (!fallbackTimer) {
        fallbackTimer = setTimeout(() => setState({ fallbackPolling: true }), FALLBACK_AFTER_MS);
      }
    });
    socket.on('connect_error', () => {
      if (!fallbackTimer) {
        fallbackTimer = setTimeout(() => setState({ fallbackPolling: true }), FALLBACK_AFTER_MS);
      }
    });
  }
  return socket;
}

export function disconnectSocket() {
  clearTimeout(fallbackTimer);
  fallbackTimer = null;
  socket?.disconnect();
  socket = null;
  setState({ connected: false, fallbackPolling: false });
}

function subscribe(l) {
  listeners.add(l);
  return () => listeners.delete(l);
}

// Also makes sure the app-wide socket exists: the layout shows this status on every page,
// including pages that never subscribe to an event (otherwise it would read "ขาดการเชื่อมต่อ").
export function useSocketStatus() {
  useEffect(() => {
    getSocket();
  }, []);
  return useSyncExternalStore(subscribe, () => state);
}

// Subscribe to one socket.io event on the app-wide socket.
export function useSocket(event, handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const s = getSocket();
    const fn = (...args) => ref.current(...args);
    s.on(event, fn);
    return () => s.off(event, fn);
  }, [event]);
}

// Runs `fn` every `intervalMs` only while socket is down long enough to be in fallback mode.
export function useFallbackPolling(fn, intervalMs = 30_000) {
  const { fallbackPolling } = useSocketStatus();
  const [, force] = useState(0);
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!fallbackPolling) return undefined;
    const t = setInterval(() => {
      ref.current();
      force((n) => n + 1);
    }, intervalMs);
    return () => clearInterval(t);
  }, [fallbackPolling, intervalMs]);
}
