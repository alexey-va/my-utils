import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync("public/push-worker.js", "utf8");
const origin = "https://my-utils.example.test";

function runWorker() {
  const registration = { showNotification: vi.fn().mockResolvedValue(undefined) };
  const clients = { matchAll: vi.fn().mockResolvedValue([]), openWindow: vi.fn().mockResolvedValue(undefined) };
  const listeners = new Map<string, (event: object) => void>();
  const self = { location: { origin }, clients, registration, addEventListener: listeners.set.bind(listeners) };
  runInNewContext(source, { self, URL });
  async function dispatch(name: string, event: object) {
    const waitUntil = vi.fn<(work: Promise<unknown>) => void>();
    listeners.get(name)!({ ...event, waitUntil });
    await waitUntil.mock.calls[0][0];
  }
  return { clients, registration, dispatch, listeners };
}

describe("Background payment notifications", () => {
  it("shows the balance from the encrypted message with a fixed local icon and a visible fallback for unreadable data", async () => {
    const { dispatch, registration, listeners } = runWorker();
    const payment = { title: "Поступление 100 ₽", body: "Баланс 250 ₽", tag: "payment-1" };
    await dispatch("push", { data: { json: () => payment } });
    expect(registration.showNotification).toHaveBeenCalledWith(payment.title, { body: payment.body, tag: payment.tag, icon: "/icon-192.png" });
    await dispatch("push", { data: { json: () => { throw new Error("invalid payload"); } } });
    expect(registration.showNotification).toHaveBeenLastCalledWith("My Utils", expect.objectContaining({ body: "Откройте раздел «Бизнес»." }));
    expect(listeners.has("fetch")).toBe(false);
  });

  it("focuses the Business page or opens it at this origin regardless of a URL in the notification", async () => {
    const { dispatch, clients } = runWorker();
    const focus = vi.fn().mockResolvedValue(undefined);
    const external = { url: "https://other.example.test/business", focus: vi.fn() };
    const url = origin + "/business";
    const notification = { close: vi.fn(), data: { url: external.url } };
    clients.matchAll.mockResolvedValueOnce([external, { url, focus }]).mockResolvedValueOnce([external]);
    await dispatch("notificationclick", { notification });
    expect(focus).toHaveBeenCalledOnce();
    expect(clients.openWindow).not.toHaveBeenCalled();
    await dispatch("notificationclick", { notification });
    expect(clients.openWindow).toHaveBeenCalledWith(url);
    expect(external.focus).not.toHaveBeenCalled();
  });
});
