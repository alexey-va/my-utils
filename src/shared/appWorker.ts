export const APP_WORKER_PATH = "/push-worker.js";

export async function registerAppWorker() {
  await navigator.serviceWorker.register(APP_WORKER_PATH);
  return navigator.serviceWorker.ready;
}
