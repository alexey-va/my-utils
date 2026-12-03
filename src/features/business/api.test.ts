import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../../api/client";
import { clearSession, storeSession } from "../../auth/session";
import { allocateBusinessPayment, clearInvoiceNotification, connectBusinessBank, createBusinessInvoice, disconnectBusinessBank, downloadBusinessReconciliation, fetchBusinessWorkspace, reverseBusinessAllocation, setBusinessCounterpartyStatus, setInvoiceNotification, syncBusinessBank } from "./api";

afterEach(() => { vi.unstubAllGlobals(); clearSession(); localStorage.clear(); });
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

describe("Business API boundary", () => {
  it("records and clears delivery on the exact invoice with 204 responses and server time by default", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await setInvoiceNotification("invoice /?#", { channel: "email", recipient: "contact@example.test" });
    await clearInvoiceNotification("invoice /?#");
    const path = "/api/admin/business/invoices/invoice%20%2F%3F%23/notification";
    expect(fetchMock).toHaveBeenNthCalledWith(1, path, expect.objectContaining({ method: "PUT", body: JSON.stringify({ channel: "email", recipient: "contact@example.test" }) }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, path, expect.objectContaining({ method: "DELETE", body: undefined }));
  });
  it("uses scoped admin endpoints, kopecks, and uncached private reads", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json({})));
    vi.stubGlobal("fetch", fetchMock);
    await fetchBusinessWorkspace("2026-10", "payer /?#");
    await createBusinessInvoice({ counterpartyId: "payer", templateId: "lease", period: "2026-11", issueDate: "2026-11-01", items: [{ description: "Test", quantity: "1.25", unit: "month", priceMinor: 12345, amountMinor: 15431 }], provider: "local" });
    await allocateBusinessPayment("invoice", "payment", 123);
    await reverseBusinessAllocation("allocation /?#");
    await connectBusinessBank("synthetic-token");
    await syncBusinessBank("2026-10-01", "2026-10-31");
    await disconnectBusinessBank();
    await setBusinessCounterpartyStatus("payer /?#", true);
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      ["/api/admin/business/?period=2026-10&counterpartyId=payer+%2F%3F%23", "GET"],
      ["/api/admin/business/invoices", "POST"], ["/api/admin/business/allocations", "POST"],
      ["/api/admin/business/allocations/allocation%20%2F%3F%23", "DELETE"],
      ["/api/admin/business/bank/connect", "POST"], ["/api/admin/business/bank/sync", "POST"], ["/api/admin/business/bank/connect", "DELETE"],
      ["/api/admin/business/counterparties/payer%20%2F%3F%23/status", "PUT"],
    ]);
    expect(fetchMock.mock.calls[0][1].cache).toBe("no-store");
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ invoiceId: "invoice", paymentId: "payment", amountMinor: 123 });
    expect(JSON.parse(fetchMock.mock.calls[7][1].body)).toEqual({ inactive: true });
    expect(localStorage.length).toBe(0);
  });
  it("downloads protected bytes after the shared JWT refresh without corrupting binary data", async () => {
    const user = { id: "test-owner", username: "test", email: "test@example.test", role: "ADMIN" as const, mustChangePassword: false };
    storeSession(user, "expired-synthetic");
    const bytes = new Uint8Array([37, 80, 68, 70, 0, 255, 128]);
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(init).not.toHaveProperty("responseType");
      if (url === "/api/auth/refresh") return json({ user, token: "fresh-synthetic" });
      if (new Headers(init.headers).get("Authorization") === "Bearer expired-synthetic") return new Response(null, { status: 401 });
      return new Response(bytes, { headers: { "content-type": "application/pdf" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await apiRequest<Blob>("/api/admin/business/files/test", { responseType: "blob", cache: "no-store" });
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("downloads the selected reconciliation as a private PDF with a distinct filename", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70, 0, 255]);
    const fetchMock = vi.fn().mockResolvedValue(new Response(bytes, { headers: { "content-type": "application/pdf" } }));
    vi.stubGlobal("fetch", fetchMock);
    const create = vi.fn<(blob: Blob) => string>().mockReturnValue("blob:reconciliation");
    const revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.href).toBe("blob:reconciliation");
      expect(this.download).toBe("Акт сверки — Тест — 2030-01-01_2030-02-15.pdf");
    });
    vi.useFakeTimers();
    try {
      await downloadBusinessReconciliation({ id: "group:example", name: "Тест" }, "2030-01-01", "2030-02-15");
      expect(fetchMock).toHaveBeenCalledWith("/api/admin/business/reconciliation?counterpartyId=group%3Aexample&from=2030-01-01&to=2030-02-15", expect.objectContaining({ method: "GET", cache: "no-store" }));
      expect(new Uint8Array(await create.mock.calls[0][0].arrayBuffer())).toEqual(bytes);
      expect(click).toHaveBeenCalledOnce();
      vi.runOnlyPendingTimers();
      expect(revoke).toHaveBeenCalledWith("blob:reconciliation");
    } finally {
      click.mockRestore();
      vi.useRealTimers();
    }
  });
});
