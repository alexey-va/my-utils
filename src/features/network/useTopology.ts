import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../api/errors";
import { fetchNetworkTopology } from "./api";
import type { NetworkTopology } from "./types";

type Snapshot = { data: NetworkTopology; received: number };

export function useTopology() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [clock, setClock] = useState(Date.now);
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    try {
      const data = await fetchNetworkTopology(controller.signal);
      if (pending.current !== controller) return;
      if (!Array.isArray(data?.nodes) || !Array.isArray(data.routes) || !Array.isArray(data.links)
        || !Number.isFinite(Date.parse(data.generated_at)) || !(data.interval_seconds > 0) || !(data.window_seconds > 0)) {
        throw new Error("Missing topology");
      }
      const received = Date.now();
      setSnapshot((previous) => ({
        data,
        received: previous?.data.generated_at === data.generated_at ? previous.received : received,
      }));
      setError(null);
    } catch (reason) {
      if (pending.current !== controller) return;
      if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
        setSnapshot(null);
        setError("Войдите с правами администратора, чтобы открыть карту сети.");
      } else {
        setError("Не удалось обновить карту сети.");
      }
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [refresh]);

  const interval = snapshot?.data.interval_seconds ?? 30;
  useEffect(() => {
    function resume() {
      if (document.visibilityState === "hidden") return;
      setClock(Date.now());
      void refresh();
    }
    const ageTimer = window.setInterval(() => setClock(Date.now()), 5_000);
    const pollTimer = window.setInterval(resume, interval * 1_000);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      window.clearInterval(ageTimer);
      window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [interval, refresh]);

  // Measure age relative to server time, even while polling fails or the local clock is off.
  const now = snapshot ? Date.parse(snapshot.data.generated_at) + Math.max(0, clock - snapshot.received) : clock;
  return { data: snapshot?.data, now, loading, error, refresh };
}
