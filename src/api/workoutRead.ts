import { apiClient } from "./client";

/** Workout and health read endpoints serve the same data to guests and signed-in users. */
export async function readWorkoutData<T>(path: string): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  try {
    return await apiClient.get<T>(path, {
      skipAuth: true,
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}
