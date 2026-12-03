import { readWorkoutData } from "./workoutRead";
import { apiEndpoints } from "./endpoints";
import type { HealthBodyWeightHistory } from "./types";

export function fetchHealthBodyWeightHistory(days = 0): Promise<HealthBodyWeightHistory> {
  const query = days > 0 ? `?days=${days}` : "";
  return readWorkoutData<HealthBodyWeightHistory>(`${apiEndpoints.healthWeight}${query}`);
}
