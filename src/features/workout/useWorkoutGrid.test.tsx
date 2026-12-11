import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { message } from "antd";
import { apiClient } from "../../api";
import { ApiError } from "../../api/errors";
import { apiEndpoints } from "../../api/endpoints";
import type { WorkoutSnapshot } from "../../api/types";
import { WorkoutLocaleProvider } from "./workoutLocale";
import { useWorkoutGrid } from "./useWorkoutGrid";

const wrapper = ({ children }: { children: ReactNode }) => (
  <WorkoutLocaleProvider>{children}</WorkoutLocaleProvider>
);
const snapshot = (name: string): WorkoutSnapshot => ({
  exercises: [{ id: "one", name, muscleGroup: "back" }],
  grid: {
    dates: [],
    rows: [{ exerciseId: "one", exerciseName: name, cells: {} }],
  },
});
const twoExerciseSnapshot = (firstDate: string): WorkoutSnapshot => {
  const data = snapshot("First");
  const cell = { weightKg: 20, setCount: 1, repsPerSet: 10, maxReps: 10, display: "20 × 10" };
  data.exercises.push({ id: "two", name: "Second", muscleGroup: "chest" });
  data.grid.dates = ["2026-01-01", "2026-04-02"];
  data.grid.rows[0].cells[firstDate] = cell;
  data.grid.rows.push({
    exerciseId: "two",
    exerciseName: "Second",
    cells: { "2026-01-01": cell, "2026-04-02": cell },
  });
  return data;
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Workout snapshot lifecycle", () => {
  it("skips an inactive default but preserves the user's choice across reloads", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue(twoExerciseSnapshot("2026-01-01"));
    const { result } = renderHook(useWorkoutGrid, { wrapper });
    await waitFor(() => expect(result.current.selectedExerciseId).toBe("two"));
    act(() => result.current.selectExercise("one"));
    await act(async () => { await result.current.reload(); });
    expect(result.current.selectedExerciseId).toBe("one");
  });

  it("keeps a backdated move visible only after the save succeeds", async () => {
    vi.spyOn(apiClient, "get")
      .mockResolvedValueOnce(twoExerciseSnapshot("2026-04-02"))
      .mockResolvedValueOnce(twoExerciseSnapshot("2026-01-01"));
    const pending = deferred<void>();
    vi.spyOn(apiClient, "post")
      .mockRejectedValueOnce(new ApiError(503, "Unavailable"))
      .mockReturnValueOnce(pending.promise);
    vi.spyOn(message, "error").mockImplementation(() => (() => {}) as never);
    const { result } = renderHook(useWorkoutGrid, { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.selectExercise("two"));
    const move = () => result.current.moveEntry(
      { exerciseId: "one", fromDate: "2026-04-02" }, "one", "2026-01-01",
    );
    await act(async () => { move(); });
    expect(message.error).toHaveBeenCalledOnce();
    expect(result.current.selectedExerciseId).toBe("two");
    act(move);
    expect(result.current.selectedExerciseId).toBe("two");
    await act(async () => { pending.resolve(); });
    expect(result.current.grid.rows[0].cells["2026-01-01"]).toBeDefined();
    expect(result.current.selectedExerciseId).toBe("one");
  });

  it("stops a stalled response body and recovers with a fresh request", async () => {
    vi.useFakeTimers();
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockImplementationOnce(async (_url, init) => new Response(new ReadableStream({
        start(stream) {
          stream.enqueue(new TextEncoder().encode("{"));
          init?.signal?.addEventListener("abort", () => stream.error(new DOMException("Aborted", "AbortError")));
        },
      }), { headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(Response.json(snapshot("Recovered")));
    const { result } = renderHook(useWorkoutGrid, { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeTruthy();
    await act(async () => { await result.current.reload(); });
    expect(result.current.exercises[0].name).toBe("Recovered");
    expect(result.current.error).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("loads one snapshot and ignores an earlier response that finishes last", async () => {
    const first = deferred<WorkoutSnapshot>();
    vi.spyOn(apiClient, "get")
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(snapshot("Current"));
    const { result } = renderHook(useWorkoutGrid, { wrapper });
    await act(async () => {
      await result.current.reload();
    });
    await act(async () => {
      first.resolve(snapshot("Old"));
    });
    expect(result.current.exercises[0].name).toBe("Current");
    expect(apiClient.get).toHaveBeenCalledWith(apiEndpoints.workouts.snapshot, {
      skipAuth: true,
      credentials: "omit",
      cache: "no-store",
      signal: expect.any(AbortSignal),
    });
    expect(result.current.loading).toBe(false);
  });
  it("keeps committed data and refresh version stable until the write succeeds", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue(snapshot("Exercise"));
    const pending = deferred<void>();
    vi.spyOn(apiClient, "post").mockReturnValue(pending.promise);
    const { result } = renderHook(useWorkoutGrid, { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    let saving!: Promise<void>;
    act(() => {
      saving = result.current.saveEntry({
        exerciseId: "one",
        performedOn: "2026-09-07",
        weightKg: 20,
        setCount: 3,
        repsPerSet: 10,
        maxReps: 10,
      });
    });
    expect(result.current.saving).toBe(true);
    expect(result.current.dataVersion).toBe(0);
    expect(apiClient.get).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve();
      await saving;
    });
    expect(result.current.dataVersion).toBe(1);
    expect(apiClient.get).toHaveBeenCalledTimes(2);
    expect(result.current.saving).toBe(false);
  });
  it("reports a failed read and recovers through retry", async () => {
    vi.spyOn(apiClient, "get")
      .mockRejectedValueOnce(new ApiError(503, "Unavailable"))
      .mockResolvedValueOnce(snapshot("Recovered"));
    const { result } = renderHook(useWorkoutGrid, { wrapper });
    await waitFor(() => expect(result.current.error).toBe("Unavailable"));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.error).toBeNull();
    expect(result.current.exercises[0].name).toBe("Recovered");
  });
  it("keeps the journal after a failed save and unlocks the form", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue(snapshot("Unchanged"));
    vi.spyOn(apiClient, "post").mockRejectedValue(
      new ApiError(503, "Unavailable"),
    );
    vi.spyOn(message, "error").mockImplementation(() => (() => {}) as never);
    const { result } = renderHook(useWorkoutGrid, { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await expect(
        result.current.saveEntry({
          exerciseId: "one",
          performedOn: "2026-09-07",
          weightKg: 20,
          setCount: 3,
          repsPerSet: 10,
          maxReps: 10,
        }),
      ).rejects.toThrow("Unavailable");
    });
    expect(result.current.exercises[0].name).toBe("Unchanged");
    expect(result.current.saving).toBe(false);
    expect(result.current.dataVersion).toBe(0);
  });
});
