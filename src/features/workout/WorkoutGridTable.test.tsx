import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Exercise, WorkoutGrid } from "../../api/types";
import WorkoutGridTable from "./WorkoutGridTable";
import { WorkoutLocaleProvider } from "./workoutLocale";

const exercises: Exercise[] = [{ id: "bench", name: "Bench press", muscleGroup: "chest" }];
const grid: WorkoutGrid = {
  dates: ["2026-09-07", "2026-09-08"],
  rows: [{
    exerciseId: "bench",
    exerciseName: "Bench press",
    cells: {
      "2026-09-07": {
        weightKg: 20,
        setCount: 1,
        repsPerSet: 10,
        maxReps: 10,
        display: "20 × 10",
      },
    },
  }],
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "elementFromPoint");
});

it("folds only exercises last logged at least 45 days before the last workout", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 27, 12));
  const cell = grid.rows[0].cells["2026-09-07"];
  const history: WorkoutGrid = {
    dates: [
      "2026-04-04", "2026-03-19", "2026-02-10", "2026-02-03",
      "2026-02-02", "2026-01-29", "2026-01-25",
    ],
    rows: [
      { exerciseId: "bench", exerciseName: "Bench press", cells: { "2026-02-02": cell } },
      { exerciseId: "squat", exerciseName: "Squat", cells: { "2026-02-03": cell } },
      { exerciseId: "new", exerciseName: "New exercise", cells: {} },
      {
        exerciseId: "row",
        exerciseName: "Row",
        cells: { "2026-01-25": cell, "2026-02-10": cell, "2026-03-19": cell },
      },
    ],
  };
  const table = (selectedExerciseId?: string) => (
    <WorkoutLocaleProvider>
      <WorkoutGridTable
        exercises={exercises}
        grid={history}
        selectedExerciseId={selectedExerciseId}
        onSelectExercise={vi.fn()}
        onMoveCell={vi.fn()}
        onUpdateCell={vi.fn()}
      />
    </WorkoutLocaleProvider>
  );
  const { rerender } = render(table());

  expect(screen.queryByText("Bench press")).not.toBeInTheDocument();
  expect(screen.getByText("Squat")).toBeInTheDocument();
  expect(screen.getByText("New exercise")).toBeInTheDocument();
  expect(screen.getByText("7 days off so far")).toBeInTheDocument();
  const breaks = () => screen.getAllByText(/-day break/).map((el) => el.textContent);
  // The empty Jan 29 column and hidden Feb 2 row must not distort the gaps.
  expect(breaks()).toEqual(["7-day break", "36-day break"]);
  const hiddenDate = screen.getByTitle(/Show hidden exercises for .*Feb 2/);
  expect(hiddenDate.closest("th")).toHaveTextContent("7-day break");
  fireEvent.click(hiddenDate);
  expect(screen.getByText("Bench press")).toBeInTheDocument();
  expect(breaks()).toEqual(["7-day break", "36-day break"]);
  fireEvent.click(screen.getByText("Hide 1 inactive"));
  expect(screen.queryByText("Bench press")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Show 1 more"));
  expect(screen.getByText("Bench press")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Hide 1 inactive"));
  rerender(table("bench"));
  expect(screen.getByText("Bench press")).toBeInTheDocument();
  expect(screen.queryByText("Show 1 more")).not.toBeInTheDocument();
  rerender(table("squat"));
  expect(screen.queryByText("Bench press")).not.toBeInTheDocument();
});

it("uses the same filled cell for every volume, keeping volume in the tooltip", () => {
  const row = grid.rows[0];
  const cell = row.cells["2026-09-07"];
  const entries = {
    dates: [...grid.dates, "2026-09-09", "2026-09-10"],
    rows: [{
      ...row,
      cells: {
        ...row.cells,
        "2026-09-08": { ...cell, weightKg: 0, display: "10 reps" },
        "2026-09-09": { ...cell, weightKg: 60, display: "60 × 10" },
      },
    }],
  };
  const { container } = render(
    <WorkoutLocaleProvider>
      <WorkoutGridTable
        exercises={exercises}
        grid={entries}
        onSelectExercise={vi.fn()}
        onMoveCell={vi.fn()}
        onUpdateCell={vi.fn()}
      />
    </WorkoutLocaleProvider>,
  );
  const filled = container.querySelectorAll('td[data-empty="false"]');
  expect(filled).toHaveLength(3);
  for (const td of filled) expect(td.className).toBe(filled[0].className);
  expect(container.querySelector('td[data-empty="true"]')).toHaveClass("workout-grid__cell--empty");
  expect(screen.getByText("60 × 10")).toHaveAttribute("title", expect.stringContaining("600 kg volume"));
  expect(screen.queryByText("low → high")).not.toBeInTheDocument();
});

it("keeps the grid busy and does not open another editor while a write is pending", () => {
  const { container } = render(
    <WorkoutLocaleProvider>
      <WorkoutGridTable
        exercises={exercises}
        grid={grid}
        loading
        onSelectExercise={vi.fn()}
        onMoveCell={vi.fn()}
        onUpdateCell={vi.fn()}
      />
    </WorkoutLocaleProvider>,
  );

  expect(container.querySelector(".workout-grid")).toHaveAttribute("aria-busy", "true");

  fireEvent.click(screen.getByRole("button", { name: "20 × 10" }));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("does not commit a drag that became busy before release", async () => {
  const onMoveCell = vi.fn();
  const { container, rerender } = render(
    <WorkoutLocaleProvider>
      <WorkoutGridTable
        exercises={exercises}
        grid={grid}
        loading={false}
        onSelectExercise={vi.fn()}
        onMoveCell={onMoveCell}
        onUpdateCell={vi.fn()}
      />
    </WorkoutLocaleProvider>,
  );
  const target = container.querySelector<HTMLElement>(
    '[data-workout-grid-drop][data-exercise-id="bench"][data-date="2026-09-08"]',
  );
  expect(target).not.toBeNull();
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => target,
  });

  fireEvent.mouseDown(screen.getByRole("button", { name: "20 × 10" }), {
    clientX: 10,
    clientY: 10,
  });
  fireEvent.mouseMove(document, { clientX: 20, clientY: 20 });
  await waitFor(() => expect(document.querySelector("[data-workout-drag-overlay]")).toBeInTheDocument());

  rerender(
    <WorkoutLocaleProvider>
      <WorkoutGridTable
        exercises={exercises}
        grid={grid}
        loading
        onSelectExercise={vi.fn()}
        onMoveCell={onMoveCell}
        onUpdateCell={vi.fn()}
      />
    </WorkoutLocaleProvider>,
  );
  await waitFor(() => expect(document.querySelector("[data-workout-drag-overlay]")).toBeInTheDocument());
  fireEvent.mouseUp(document, { clientX: 20, clientY: 20 });

  expect(onMoveCell).not.toHaveBeenCalled();
});
