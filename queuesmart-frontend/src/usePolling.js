import { useEffect, useRef } from "react";

// Same cadence Queue Status used before polling was shared across pages.
export const LIVE_REFRESH_MS = 10000;

// Re-reads the server on an interval. The callback is kept in a ref so an
// inline function does not reset the timer on every render.
export function usePolling(callback, { intervalMs = LIVE_REFRESH_MS, paused = false } = {}) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (paused) return undefined;
    const timer = setInterval(() => {
      callbackRef.current();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, paused]);
}
