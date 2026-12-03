import { apiClient } from "../../api/client";
import { apiEndpoints } from "../../api/endpoints";
import { ApiError } from "../../api/errors";

const WORKER_PATH = "/push-worker.js";

export type PaymentPushDevice = {
  manager: PushManager;
  publicKey: string;
  subscription: PushSubscription | null;
};

function needsHomeScreen(): boolean {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  return ios && !standalone && !window.matchMedia("(display-mode: standalone)").matches;
}

function saveSubscription(subscription: PushSubscription, signal?: AbortSignal): Promise<void> {
  const keys = subscription.toJSON().keys;
  if (!keys?.auth || !keys.p256dh) throw new Error("Missing browser subscription keys");
  return apiClient.put(apiEndpoints.admin.businessPushSubscriptions, {
    endpoint: subscription.endpoint,
    keys: { auth: keys.auth, p256dh: keys.p256dh },
  }, { signal });
}

export function removePaymentPushEndpoint(endpoint: string): Promise<void> {
  return apiClient.delete(apiEndpoints.admin.businessPushSubscriptions, { json: { endpoint } });
}

export async function preparePaymentPush(signal: AbortSignal): Promise<PaymentPushDevice | "install" | null> {
  const install = needsHomeScreen();
  if (!install && !("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return null;

  let publicKey: string;
  try {
    ({ publicKey } = await apiClient.get<{ publicKey: string }>(apiEndpoints.admin.businessPush, { cache: "no-store", signal }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
  if (!publicKey) throw new Error("Missing application server key");
  if (install) return "install";
  signal.throwIfAborted();
  await navigator.serviceWorker.register(WORKER_PATH);
  const { pushManager: manager } = await navigator.serviceWorker.ready;
  let subscription = await manager.getSubscription();
  signal.throwIfAborted();
  if (subscription) {
    const previousKey = subscription.options.applicationServerKey;
    const encoded = previousKey && btoa(String.fromCharCode(...new Uint8Array(previousKey))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (encoded && encoded !== publicKey) {
      // The push service binds each subscription to the application server key used to create it.
      await subscription.unsubscribe();
      await removePaymentPushEndpoint(subscription.endpoint);
      subscription = null;
    } else {
      // Repair registration if the user closed the app before a previous PUT completed.
      await saveSubscription(subscription, signal);
    }
  }
  return { manager, publicKey, subscription };
}

export async function enablePaymentPush(device: PaymentPushDevice): Promise<PushSubscription> {
  // subscribe() requests permission. Keep it in the tap handler's synchronous call chain on iOS.
  const subscription = await device.manager.subscribe({ userVisibleOnly: true, applicationServerKey: device.publicKey });
  try {
    await saveSubscription(subscription);
    return subscription;
  } catch (error) {
    await subscription.unsubscribe().catch(() => undefined);
    throw error;
  }
}

/** Revoke this device locally after a successful logout. The session can no longer authorize an API call. */
export async function unsubscribeBusinessPushOnLogout(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const timeout = AbortSignal.timeout(1500);
  async function revoke() {
    const registration = await navigator.serviceWorker.getRegistration("/");
    if (registration?.active?.scriptURL !== new URL(WORKER_PATH, location.origin).href) return;
    const subscription = await registration.pushManager.getSubscription();
    if (!timeout.aborted) await subscription?.unsubscribe();
  }
  await Promise.race([
    revoke().catch(() => undefined),
    new Promise<void>(resolve => timeout.addEventListener("abort", () => resolve(), { once: true })),
  ]);
}
