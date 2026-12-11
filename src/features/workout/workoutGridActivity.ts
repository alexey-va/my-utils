import type { WorkoutGrid } from "../../api/types";
import { sortGridDatesOldestFirst } from "./workoutGridMutations";

export const INACTIVE_EXERCISE_DAYS = 45;
const MIN_BREAK_DAYS = 7;

// ISO date-only strings parse at UTC midnight, independent of DST.
function daysBetween(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

export function workoutBreakDays(previous: string | undefined, next: string) {
  const days = previous ? daysBetween(previous, next) - 1 : 0;
  return days >= MIN_BREAK_DAYS ? days : 0;
}

export function workoutGridActivity(grid: WorkoutGrid) {
  const lastDateByExercise = new Map<string, string>();
  let latestDate: string | undefined;
  const columns = sortGridDatesOldestFirst(grid.dates).map((date) => {
    let active = false;
    for (const row of grid.rows) {
      if (row.cells[date]) {
        active = true;
        lastDateByExercise.set(row.exerciseId, date);
      }
    }
    const breakDays = active ? workoutBreakDays(latestDate, date) : 0;
    if (active) latestDate = date;
    return { date, active, breakDays };
  });

  // Anchor the filter to the journal so a break never hides the whole routine.
  const inactiveIds = new Set<string>();
  for (const [id, date] of lastDateByExercise) {
    if (latestDate && daysBetween(date, latestDate) >= INACTIVE_EXERCISE_DAYS) {
      inactiveIds.add(id);
    }
  }
  return { columns, latestDate, lastDateByExercise, inactiveIds };
}
