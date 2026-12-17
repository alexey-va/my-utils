import { useEffect, useRef } from "react";

const REFRESH_INTERVAL = 60_000;
const RESUME_DEDUP_MS = 1_000;

export function useBusinessAutoRefresh(enabled: boolean, refresh: () => void) {
  const latest = useRef(refresh);
  const lastRefresh = useRef(-Infinity);
  useEffect(() => { latest.current = refresh; }, [refresh]);

  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    const { signal } = controller;
    const active = () => navigator.onLine && document.visibilityState === "visible";
    let timer = active() ? window.setTimeout(check, REFRESH_INTERVAL) : undefined;

    function check() {
      window.clearTimeout(timer);
      if (!active()) {
        lastRefresh.current = -Infinity;
        return;
      }
      timer = window.setTimeout(check, REFRESH_INTERVAL);
      // One return to the tab can fire visibilitychange, focus and online together.
      const now = performance.now();
      if (now - lastRefresh.current < RESUME_DEDUP_MS) return;
      lastRefresh.current = now;
      latest.current();
    }

    document.addEventListener("visibilitychange", check, { signal });
    window.addEventListener("focus", check, { signal });
    window.addEventListener("online", check, { signal });
    window.addEventListener("offline", check, { signal });
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [enabled]);
}
