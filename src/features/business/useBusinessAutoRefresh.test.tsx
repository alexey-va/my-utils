import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBusinessAutoRefresh } from "./useBusinessAutoRefresh";

describe("useBusinessAutoRefresh", () => {
  let visible: boolean;
  let online: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    visible = online = true;
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible ? "visible" : "hidden");
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("uses the latest callback without restarting the minute on each render", () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender } = renderHook(refresh => useBusinessAutoRefresh(true, refresh), { initialProps: first });
    vi.advanceTimersByTime(59_999);
    rerender(latest);
    expect(first).not.toHaveBeenCalled();
    expect(latest).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(latest).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(latest).toHaveBeenCalledTimes(2);
  });

  it("refreshes once on return and waits a full minute before the next poll", () => {
    const refresh = vi.fn();
    renderHook(() => useBusinessAutoRefresh(true, refresh));
    visible = false;
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(window, new Event("focus"));
    vi.advanceTimersByTime(119_900);
    expect(refresh).not.toHaveBeenCalled();

    visible = true;
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(window, new Event("focus"));
    fireEvent(window, new Event("online"));
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(59_999);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("ignores focus while offline and resumes on reconnect or focus alone", () => {
    const refresh = vi.fn();
    renderHook(() => useBusinessAutoRefresh(true, refresh));
    online = false;
    fireEvent(window, new Event("offline"));
    vi.advanceTimersByTime(120_000);
    fireEvent(window, new Event("focus"));
    expect(refresh).not.toHaveBeenCalled();

    online = true;
    fireEvent(window, new Event("online"));
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5_000);
    fireEvent(window, new Event("focus"));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("removes listeners and timers when disabled or unmounted", () => {
    const refresh = vi.fn();
    const { rerender, unmount } = renderHook(enabled => useBusinessAutoRefresh(enabled, refresh), { initialProps: true });
    rerender(false);
    vi.advanceTimersByTime(60_000);
    fireEvent(window, new Event("focus"));
    expect(refresh).not.toHaveBeenCalled();
    rerender(true);
    fireEvent(window, new Event("focus"));
    expect(refresh).toHaveBeenCalledTimes(1);
    unmount();
    vi.advanceTimersByTime(60_000);
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(window, new Event("online"));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
