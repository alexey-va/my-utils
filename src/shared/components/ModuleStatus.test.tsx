import { Suspense } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { lazySection } from "../lazySection";
import ModuleStatus from "./ModuleStatus";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("offers recovery for a stalled import and shows the section if it finally loads", async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<{ default: () => React.ReactNode }>();
  const Section = lazySection(() => pending.promise);
  render(<Suspense fallback={<ModuleStatus />}><Section /></Suspense>);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();

  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  expect(screen.getByRole("button", { name: "Reload page" })).toBeVisible();
  await act(async () => pending.resolve({ default: () => <h2>Progress</h2> }));
  expect(screen.getByRole("heading", { name: "Progress" })).toBeVisible();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("keeps the page usable after a failed import and provides an explicit reload", async () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { ...window.location, reload });
  const Section = lazySection<object>(async () => { throw new TypeError("Module unavailable"); });
  render(
    <><h1>Workout</h1><Suspense fallback={<ModuleStatus />}><Section /></Suspense></>,
  );
  const retry = await screen.findByRole("button", { name: "Reload page" });
  expect(screen.getByRole("heading", { name: "Workout" })).toBeVisible();
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(retry);
  expect(reload).toHaveBeenCalledOnce();
});
