import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PaymentPushControl from "./PaymentPushControl";
import { unsubscribeBusinessPushOnLogout } from "./paymentPush";

const config = "/api/admin/business/push";
const endpoint = "https://push.example.test/device";
const keys = { auth: "auth", p256dh: "p256dh" };
const label = "Уведомления о поступлениях";

function browser() {
  const subscription = {
    endpoint, options: { applicationServerKey: null }, toJSON: () => ({ endpoint, keys, expirationTime: null }),
    unsubscribe: vi.fn().mockResolvedValue(true),
  };
  const manager = { getSubscription: vi.fn().mockResolvedValue(null), subscribe: vi.fn().mockResolvedValue(subscription) };
  const registration = { active: { scriptURL: new URL("/push-worker.js", location.origin).href }, pushManager: manager };
  const worker = { register: vi.fn().mockResolvedValue(registration), ready: Promise.resolve(registration), getRegistration: vi.fn().mockResolvedValue(registration) };
  vi.stubGlobal("Notification", { permission: "default" });
  vi.stubGlobal("PushManager", class {});
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: worker });
  const request = vi.fn<(path: string, init: RequestInit) => Promise<Response>>(async path =>
    path === config ? Response.json({ publicKey: "test-key" }) : new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", request);
  return { manager, worker, subscription, request };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("Payment push on this device", () => {
  it("requests permission directly on tap and registers only the browser endpoint and keys", async () => {
    const { manager, worker, request, subscription } = browser();
    render(<PaymentPushControl />);
    const toggle = await screen.findByRole("switch", { name: label });
    expect(worker.register).toHaveBeenCalledWith("/push-worker.js");
    expect(request).toHaveBeenCalledTimes(1);
    expect(manager.subscribe).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(manager.subscribe).toHaveBeenCalledWith({ applicationServerKey: "test-key", userVisibleOnly: true });
    await waitFor(() => expect(toggle).toBeChecked());
    expect(request).toHaveBeenCalledWith(config + "/subscriptions", expect.objectContaining({ method: "PUT", body: JSON.stringify({ endpoint, keys }) }));
    fireEvent.click(toggle);
    await waitFor(() => expect(request).toHaveBeenCalledWith(config + "/subscriptions", expect.objectContaining({ method: "DELETE", body: JSON.stringify({ endpoint }) })));
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
    expect(toggle).not.toBeChecked();
  });

  it("rolls back a subscription after a failed save and allows another tap", async () => {
    const { request, subscription } = browser();
    render(<PaymentPushControl />);
    const toggle = await screen.findByRole("switch", { name: label });
    request.mockRejectedValueOnce(new TypeError("network unavailable"));
    fireEvent.click(toggle);
    expect(await screen.findByRole("status")).toHaveTextContent("Не удалось включить");
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it("keeps local delivery off and retries only server cleanup after a failed DELETE", async () => {
    const { manager, request, subscription } = browser();
    manager.getSubscription.mockResolvedValue(subscription);
    render(<PaymentPushControl />);
    const toggle = await screen.findByRole("switch", { name: label });
    expect(toggle).toBeChecked();
    expect(request).toHaveBeenCalledWith(config + "/subscriptions", expect.objectContaining({ method: "PUT" }));
    request.mockRejectedValueOnce(new TypeError("offline"));
    fireEvent.click(toggle);
    expect(await screen.findByRole("status")).toHaveTextContent("Уведомления выключены на устройстве");
    expect(toggle).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(request.mock.calls.slice(-2).map(([, init]) => init.method)).toEqual(["DELETE", "DELETE"]);
    expect(manager.subscribe).not.toHaveBeenCalled();
  });

  it("shows a Home Screen hint only after the owner check succeeds on iPhone", async () => {
    const { request, worker } = browser();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
    request.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const first = render(<PaymentPushControl />);
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();
    render(<PaymentPushControl />);
    const hint = await screen.findByText(/Добавьте My Utils на экран «Домой»/);
    expect(hint).not.toBeVisible();
    fireEvent.click(screen.getByLabelText(label, { selector: "summary" }));
    expect(hint).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(worker.register).not.toHaveBeenCalled();
  });

  it("revokes the existing subscription on explicit logout using only the local provider", async () => {
    const { manager, request, subscription, worker } = browser();
    manager.getSubscription.mockResolvedValue(subscription);
    await unsubscribeBusinessPushOnLogout();
    expect(worker.getRegistration).toHaveBeenCalledWith("/");
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
    expect(worker.register).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });
});
