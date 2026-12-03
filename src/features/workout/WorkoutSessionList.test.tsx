import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ProgressPoint } from "../../api/types";
import WorkoutSessionList from "./WorkoutSessionList";
import { WORKOUT_LOCALE_STORAGE_KEY, WorkoutLocaleProvider } from "./workoutLocale";

const first: ProgressPoint = {
  date: "2026-09-10", weightKg: 40, setCount: 3, repsPerSet: 10, maxReps: 10, volume: 1200,
};
const latest: ProgressPoint = {
  ...first, date: "2026-09-15", weightKg: 45, setReps: [10, 9, 8], volume: 1215,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  { locale: "ru", weight: "45 кг", edit: "Изменить", volume: "1 215 кг", delta: "+15 кг" },
  { locale: "en", weight: "45 kg", edit: "Edit", volume: "1,215 kg", delta: "+15 kg" },
])("opens a compact $locale session with its actual reps, volume, changes and edit action", async ({ locale, weight, edit, volume, delta }) => {
  localStorage.setItem(WORKOUT_LOCALE_STORAGE_KEY, locale);
  const onEdit = vi.fn();
  render(<WorkoutLocaleProvider><WorkoutSessionList points={[first, latest]} onEdit={onEdit} /></WorkoutLocaleProvider>);

  const summary = (await screen.findByText("10/9/8")).closest("summary")!;
  const entry = within(summary.parentElement!);
  expect(summary).toHaveTextContent(weight);
  expect(screen.getByText("3×10")).toBeVisible();
  expect(entry.getByText(volume)).not.toBeVisible();
  fireEvent.click(summary);
  expect(entry.getByText(volume)).toBeVisible();
  expect(entry.getByText(delta)).toBeVisible();
  fireEvent.click(entry.getByRole("button", { name: edit }));
  expect(onEdit).toHaveBeenCalledWith(expect.objectContaining(latest));
});

it("keeps all session columns in the desktop table", async () => {
  const media = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation(query => ({
    ...media(query), matches: query === "(min-width: 768px)",
  }));
  render(<WorkoutLocaleProvider><WorkoutSessionList points={[first, latest]} /></WorkoutLocaleProvider>);

  expect(await screen.findByRole("columnheader", { name: "Sets × reps" })).toBeVisible();
  expect(screen.getByRole("columnheader", { name: "Δ vol" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "10/9/8" })).toBeVisible();
  expect(screen.queryByRole("region", { name: "Sessions" })).not.toBeInTheDocument();
});
