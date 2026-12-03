import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { apiClient } from "./api";
import { apiEndpoints } from "./api/endpoints";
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
  it("renders only the visible administrator menu items on the first authenticated paint", () => {
    storeSession(admin, "signed-token");
    window.history.replaceState({}, "", "/wireguard");
    vi.spyOn(apiClient, "get").mockResolvedValue([]);

    render(<App />);

    expect(screen.getByRole("menuitem", { name: /VPN/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Agents|Temporal|Admin panel/ })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /RCNet/ })).toBeInTheDocument();
  });

  it("shows the direct sign-in form while recovery is pending and returns a restored session to its tab", async () => {
    window.history.replaceState({}, "", "/login?to=%2Fproperties");
    let finishRefresh!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finishRefresh = resolve; })));
    vi.spyOn(apiClient, "get").mockResolvedValue([]);

    render(<App />);

    expect(screen.getByLabelText("Password")).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: /VPN/ })).not.toBeInTheDocument();
    await act(async () => finishRefresh(renewed()));
    expect(await screen.findByRole("heading", { name: "Properties" }, { timeout: 10_000 })).toBeVisible();
    expect(window.location.pathname).toBe("/properties");
  }, 15_000);

  it("keeps a previous account out of view when a manual sign-in overlaps cookie recovery", async () => {
    window.history.replaceState({}, "", "/login?to=%2Fproperties");
    let finishRefresh!: (response: Response) => void;
    let finishLogin!: (response: Response) => void;
    const fetch = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finishRefresh = resolve; }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finishLogin = resolve; }));
    vi.stubGlobal("fetch", fetch);
    const login = vi.spyOn(authProvider, "login");
    render(<App />);

    fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "another-user" } });
    const password = screen.getByLabelText("Password");
    fireEvent.change(password, { target: { value: "secret" } });
    fireEvent.submit(password.closest("form")!);
    await waitFor(() => expect(login).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => finishRefresh(renewed()));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const userDuringLogin = getSessionSnapshot().user;
    const showedAdmin = Boolean(screen.queryByRole("menuitem", { name: /VPN/ }));
    await act(async () => finishLogin(Response.json({ message: "Invalid credentials" }, { status: 401 })));

    expect(userDuringLogin).toBeNull();
    expect(showedAdmin).toBe(false);
    expect(await screen.findByText("Invalid credentials")).toBeVisible();
    expect(window.location.pathname).toBe("/login");
  }, 15_000);

  it("returns an expired session to its original protected URL after sign in", async () => {
    const target = "/wireguard?view=peers&name=A%26B#device";
    window.history.replaceState({}, "", target);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 401 })));
    vi.spyOn(apiClient, "post").mockResolvedValue({
      token: "signed-token",
      user: admin,
    });
    vi.spyOn(apiClient, "get").mockResolvedValue([]);

    render(<App />);

    expect(screen.queryByRole("menuitem", { name: /VPN/ })).not.toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText("Username or email", {}, { timeout: 10_000 }), {
      target: { value: "freedeeml" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "secret" },
    });
    expect(window.location.pathname).toBe("/login");
    expect(new URLSearchParams(window.location.search).get("to")).toBe(target);
    fireEvent.submit(screen.getByLabelText("Password").closest("form")!);

    await waitFor(() => expect(window.location.pathname).toBe("/wireguard"), { timeout: 10_000 });
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(target);
    expect(await screen.findByRole("menuitem", { name: /VPN/ }, { timeout: 10_000 })).toBeInTheDocument();
  }, 15_000);

  it("returns through the guest menu to the last section after a full logout and login", async () => {
    storeSession(admin, "active-token");
    window.history.replaceState({}, "", "/properties?filter=test#row");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === apiEndpoints.auth.login) return renewed();
      if (url === apiEndpoints.auth.logout) return new Response(null, { status: 204 });
      if (url === apiEndpoints.admin.settings) return Response.json([]);
      return new Response(null, { status: 404 });
    }));
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Properties" }, { timeout: 10_000 })).toBeVisible();
    expect(localStorage.getItem(`my-utils.last-section.${admin.id}`)).toBe("/properties");

    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Sign in to your account" })).toHaveAttribute("href", "/login");
    }, { timeout: 10_000 });
    expect(window.location.pathname).toBe("/");
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const menu = await screen.findByRole("dialog", { name: "Menu" });
    fireEvent.click(within(menu).getByRole("button", { name: "Sign in" }));
    const username = await screen.findByLabelText("Username or email", {}, { timeout: 10_000 });
    expect(window.location.pathname + window.location.search).toBe("/login");

    fireEvent.change(username, { target: { value: admin.username } });
    const password = screen.getByLabelText("Password");
    fireEvent.change(password, { target: { value: "test-password" } });
    fireEvent.submit(password.closest("form")!);

    expect(await screen.findByRole("heading", { name: "Properties" }, { timeout: 10_000 })).toBeVisible();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/properties");
  }, 15_000);

  it("offers manual sign-in after a recovery outage and lets an offline sign-in failure be retried", async () => {
    window.history.replaceState({}, "", "/properties");
    let loginAttempts = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/refresh") return new Response(null, { status: 503 });
      if (url === "/api/auth/login" && ++loginAttempts === 1) throw new TypeError("Failed to fetch");
      return renewed();
    }));
    vi.spyOn(apiClient, "get").mockResolvedValue([]);
    render(<App />);

    fireEvent.click(await screen.findByRole("link", { name: "Sign in" }, { timeout: 10_000 }));
    const username = screen.getByLabelText("Username or email");
    const password = screen.getByLabelText("Password");
    const submit = within(password.closest("form")!).getByRole("button", { name: "Sign in" });
    fireEvent.change(username, { target: { value: "freedeeml" } });
    fireEvent.change(password, { target: { value: "secret" } });
    fireEvent(window, new Event("offline"));
    try {
      fireEvent.click(submit);
      expect(await screen.findByText("Could not reach the server. Check your connection and try again.", {}, { timeout: 10_000 })).toBeVisible();
      expect(password).toHaveValue("secret");
      expect(screen.queryByRole("menuitem", { name: /VPN/ })).not.toBeInTheDocument();
    } finally {
      fireEvent(window, new Event("online"));
    }

    fireEvent.click(submit);
    expect(await screen.findByRole("heading", { name: "Properties" }, { timeout: 10_000 })).toBeVisible();
    expect(window.location.pathname).toBe("/properties");
    expect(loginAttempts).toBe(2);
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
