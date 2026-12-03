import { readWorkoutData } from "./workoutRead";
import { apiEndpoints } from "./endpoints";
import type { HealthStepsHistory } from "./types";

export function fetchHealthStepsHistory(days = 0): Promise<HealthStepsHistory> {
  const query = days > 0 ? `?days=${days}` : "";
  return readWorkoutData<HealthStepsHistory>(`${apiEndpoints.healthSteps}${query}`);
}
