export const APP_WORKER_PATH = "/push-worker.js";

export async function registerAppWorker() {
  await navigator.serviceWorker.register(APP_WORKER_PATH);
  return navigator.serviceWorker.ready;
}

export function prepareAppShell() {
  let registration: Promise<ServiceWorkerRegistration> | undefined;

  function prepare() {
    if (!navigator.onLine || document.visibilityState !== "visible") return;
    const current = registration ??= registerAppWorker();
    void current.then(({ active }) => active?.postMessage("prepare-app-shell")).catch(() => {
      if (registration === current) registration = undefined;
    });
  }

  document.addEventListener("visibilitychange", prepare);
  window.addEventListener("online", prepare);
  window.addEventListener("pageshow", event => {
    if (event.persisted) prepare();
  });
  navigator.serviceWorker.addEventListener("controllerchange", prepare);
  prepare();
}
