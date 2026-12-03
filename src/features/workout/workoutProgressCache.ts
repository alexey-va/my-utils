import { apiEndpoints } from "../../api/endpoints";
import { readWorkoutData } from "../../api/workoutRead";
import type { ExerciseProgress } from "../../api/types";

let cacheGeneration = 0;
const cache = new Map<string, ExerciseProgress>();
const inflight = new Map<string, Promise<ExerciseProgress>>();

export function invalidateWorkoutProgress() {
  ++cacheGeneration;
  cache.clear();
  inflight.clear();
}

export function getWorkoutProgressCache(): Map<string, ExerciseProgress> {
  return cache;
}

export function getWorkoutProgressGeneration(): number {
  return cacheGeneration;
}

export function prefetchExerciseProgress(
  exerciseId: string,
  onLoaded?: (progress: ExerciseProgress) => void,
): void {
  if (!exerciseId) {
    return;
  }

  const cached = cache.get(exerciseId);
  if (cached) {
    onLoaded?.(cached);
    return;
  }

  let pending = inflight.get(exerciseId);
  if (!pending) {
    const generation = cacheGeneration;
    pending = readWorkoutData<ExerciseProgress>(apiEndpoints.workouts.exerciseProgress(exerciseId))
      .then((progress) => {
        if (generation === cacheGeneration) {
          cache.set(progress.exercise.id, progress);
          inflight.delete(exerciseId);
        }
        return progress;
      })
      .catch((err) => {
        if (generation === cacheGeneration) inflight.delete(exerciseId);
        throw err;
      });
    inflight.set(exerciseId, pending);
  }

  if (onLoaded) {
    void pending.then(onLoaded).catch(() => {
      /* hover prefetch — ignore */
    });
  }
}
