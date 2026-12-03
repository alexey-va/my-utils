import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { apiClient } from "./api";
import { clearSession, getSessionSnapshot, storeSession } from "./auth/session";
import { authProvider } from "./providers/authProvider";

const admin = {
  id: "00000000-0000-0000-0000-000000000001",
  username: "freedeeml",
  email: "freedeeml@local.invalid",
  role: "ADMIN" as const,
  mustChangePassword: false,
};

const renewed = () => Response.json({ token: "renewed-token", user: admin });

afterEach(() => {
  cleanup();
  clearSession();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  window.history.replaceState({}, "", "/");
});

describe("App authentication", () => {
  it("renders the complete administrator menu on the first authenticated paint", () => {
    storeSession(admin, "signed-token");
    window.history.replaceState({}, "", "/wireguard");
    vi.spyOn(apiClient, "get").mockResolvedValue([]);

    render(<App />);

    expect(screen.getByRole("menuitem", { name: /WireGuard/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Server Gateway/ })).toBeInTheDocument();
  });

  it("shows administrator menu items immediately after sign in", async () => {
    window.history.replaceState({}, "", "/login?to=%2Fwireguard");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 401 })));
    vi.spyOn(apiClient, "post").mockResolvedValue({
      token: "signed-token",
      user: admin,
    });
    vi.spyOn(apiClient, "get").mockResolvedValue([]);

    render(<App />);

    expect(screen.queryByRole("menuitem", { name: /WireGuard/ })).not.toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText("Username or email", {}, { timeout: 10_000 }), {
      target: { value: "freedeeml" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "secret" },
    });
    const submit = screen
      .getAllByRole("button", { name: "Sign in" })
      .find((button) => button.getAttribute("type") === "submit");
    expect(submit).toBeDefined();
    fireEvent.click(submit!);

    await waitFor(() => expect(window.location.pathname).toBe("/wireguard"), { timeout: 10_000 });
    expect(await screen.findByRole("menuitem", { name: /WireGuard/ }, { timeout: 10_000 })).toBeInTheDocument();
  }, 15_000);

  it("restores a protected page using the cookie alone and retries temporary failures", async () => {
    window.history.replaceState({}, "", "/properties");
    localStorage.setItem("token", "legacy-token");
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(renewed());
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(apiClient, "get").mockResolvedValue([]);

    render(<App />);

    expect(await screen.findByText("Could not restore your session.", {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/properties");
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("heading", { name: "Properties" }, { timeout: 10_000 })).toBeInTheDocument();
    expect(fetch).toHaveBeenLastCalledWith("/api/auth/refresh", expect.objectContaining({
      method: "POST",
      credentials: "include",
      cache: "no-store",
    }));
    expect(window.location.pathname).toBe("/properties");
    expect(getSessionSnapshot().token).toBe("renewed-token");
    expect(localStorage.getItem("token")).toBeNull();
  }, 15_000);

  it("renews the session when the app returns to the foreground two weeks later", async () => {
    storeSession(admin, "old-token");
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const fetch = vi.fn().mockResolvedValue(renewed());
    vi.stubGlobal("fetch", fetch);
    window.history.replaceState({}, "", "/properties");
    vi.spyOn(apiClient, "get").mockResolvedValue([]);

    render(<App />);
    fireEvent(document, new Event("visibilitychange"));
    expect(fetch).not.toHaveBeenCalled();

    now.mockReturnValue(14 * 24 * 60 * 60 * 1000);
    fireEvent(document, new Event("visibilitychange"));

    await waitFor(() => expect(getSessionSnapshot().token).toBe("renewed-token"));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/properties");
  });

  it("confirms sign-out only after the server clears the cookie", async () => {
    storeSession(admin, "active-token");
    const fetch = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response(null, {
        status: 200,
        headers: { "content-type": "application/json" },
      }));
    vi.stubGlobal("fetch", fetch);

    await expect(authProvider.logout({})).resolves.toMatchObject({ success: false });
    expect(getSessionSnapshot().token).toBe("active-token");

    await expect(authProvider.logout({})).resolves.toMatchObject({ success: true });
    expect(getSessionSnapshot().token).toBeNull();
  });

  it("redirects an open administrator page when the server session expires", async () => {
    storeSession(admin, "expired-token");
    window.history.replaceState({}, "", "/properties");
    vi.spyOn(apiClient, "get").mockResolvedValue([]);

    render(<App />);
    expect(await screen.findByRole("heading", { name: "Properties" }, { timeout: 10_000 })).toBeInTheDocument();

    act(() => clearSession());

    await waitFor(() => expect(window.location.pathname).toBe("/login"));
  });
});
