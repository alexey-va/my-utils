import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshSession } from "../api/client";
import { apiEndpoints } from "../api/endpoints";
import { clearSession, getSessionSnapshot } from "../auth/session";
import {
  authProvider,
  LOGIN_SESSION_RECOVERY_ERROR,
  restoreLoginSession,
  setGuestSessionRecoveryPaused,
} from "./authProvider";

const user = {
  id: "00000000-0000-0000-0000-000000000001",
  username: "my-user",
  email: "my-user@example.test",
  role: "USER",
  mustChangePassword: false,
};

const login = (identifier = user.username, signal?: AbortSignal) =>
  authProvider.login({ login: identifier, password: "test-password", redirectTo: "/workout", signal });

const loginResponse = () => Response.json({ user, token: "valid-token" });

function brokenResponse(status = 200) {
  const body = new ReadableStream({
    pull(controller) {
      controller.error(new TypeError("Response body interrupted"));
    },
  });
  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setGuestSessionRecoveryPaused(false);
  clearSession();
});

describe("sign-in and session restoration", () => {
  it("signs in using a complete response from one credential request", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(loginResponse());
    vi.stubGlobal("fetch", fetch);

    await expect(login()).resolves.toMatchObject({ success: true, redirectTo: "/workout" });

    expect(getSessionSnapshot()).toEqual({ user, token: "valid-token" });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(apiEndpoints.auth.login, expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ login: user.username, password: "test-password" }),
      credentials: "include",
      redirect: "error",
    }));
  });

  it("allows a sign-in reply after 12 seconds without sending the password again", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementationOnce((_url, init) =>
      new Promise((resolve, reject) => {
        window.setTimeout(() => resolve(loginResponse()), 12_000);
        const signal = init?.signal;
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    );
    vi.stubGlobal("fetch", fetch);

    const attempt = login();
    await vi.advanceTimersByTimeAsync(12_000);

    await expect(attempt).resolves.toMatchObject({ success: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports a manual cancellation separately and sends no recovery request", async () => {
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementationOnce((_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    );
    vi.stubGlobal("fetch", fetch);

    const attempt = login(user.username, controller.signal);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(attempt).resolves.toMatchObject({ success: false, error: { name: "LoginCancelled" } });
    expect(getSessionSnapshot().token).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("offers restoration after a successful response body breaks and waits for an explicit request", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(brokenResponse())
      .mockResolvedValueOnce(loginResponse());
    vi.stubGlobal("fetch", fetch);
    const identifier = ` ${user.email.toUpperCase()} `;

    await expect(login(identifier)).resolves.toMatchObject({
      success: false,
      error: { name: "LoginSessionRecovery" },
    });
    expect(getSessionSnapshot().token).toBeNull();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([apiEndpoints.auth.login]);

    await expect(restoreLoginSession(identifier)).resolves.toBe("restored");
    expect(fetch).toHaveBeenLastCalledWith(apiEndpoints.auth.refresh, expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
    }));
    expect(fetch.mock.calls[1][1]?.body).toBeUndefined();
    expect(getSessionSnapshot()).toEqual({ user, token: "valid-token" });
  });

  it("rejects an incomplete sign-in response before publishing it", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ user }));
    vi.stubGlobal("fetch", fetch);

    await expect(login()).resolves.toMatchObject({ success: false, error: { name: "LoginSessionRecovery" } });
    expect(getSessionSnapshot().user).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps recovery unavailable after a broken response from a configured cross-origin API", async () => {
    const apiOrigin = "https://configured.example.test";
    vi.stubEnv("VITE_API_BASE_URL", apiOrigin);
    vi.resetModules();
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(brokenResponse());
    vi.stubGlobal("fetch", fetch);
    try {
      const { authProvider, restoreLoginSession } = await import("./authProvider");

      await expect(authProvider.login({ login: user.username, password: "test-password" })).resolves
        .toMatchObject({ success: false, error: { name: "Login failed", message: "Could not confirm sign-in." } });
      await expect(restoreLoginSession(user.username)).resolves.toBe("unavailable");
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch.mock.calls[0][0]).toBe(`${apiOrigin}${apiEndpoints.auth.login}`);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("offers restoration after the sign-in body times out", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementationOnce(async (_url, init) =>
      new Response(new ReadableStream({
        start(controller) {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        },
      }), { headers: { "content-type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetch);

    const outcome = login();
    await vi.advanceTimersByTimeAsync(25_000);

    await expect(outcome).resolves.toMatchObject({ success: false, error: { name: LOGIN_SESSION_RECOVERY_ERROR } });
    expect(getSessionSnapshot().token).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not try the previous cookie after a network failure or resume during a manual attempt", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new TypeError("No response"))
      .mockResolvedValueOnce(loginResponse());
    vi.stubGlobal("fetch", fetch);
    setGuestSessionRecoveryPaused(true);

    await expect(login()).resolves.toMatchObject({ success: false, error: { name: LOGIN_SESSION_RECOVERY_ERROR } });
    await expect(refreshSession()).resolves.toBe("unavailable");
    expect(getSessionSnapshot().token).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);

    setGuestSessionRecoveryPaused(false);
    await expect(refreshSession()).resolves.toBe("refreshed");
    expect(getSessionSnapshot().token).toBe("valid-token");
  });

  it("does not offer restoration for a known 401 with an unreadable body", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(brokenResponse(401));
    vi.stubGlobal("fetch", fetch);

    await expect(login()).resolves.toMatchObject({
      success: false,
      error: { name: "Login failed", message: "Invalid credentials" },
    });
    expect(getSessionSnapshot().user).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["previous account", loginResponse, "another-user", "different-account"],
    [
      "a username that matches the submitted email",
      () => Response.json({ user: { ...user, username: "alternate@example.test" }, token: "valid-token" }),
      "alternate@example.test",
      "different-account",
    ],
    ["expired cookie", () => new Response(null, { status: 401 }), user.username, "expired"],
    ["invalid reply", () => Response.json({ user: { username: user.username }, token: "" }), user.username, "unavailable"],
  ])("rejects %s without publishing a session", async (_case, response, identifier, outcome) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(response());
    vi.stubGlobal("fetch", fetch);

    await expect(restoreLoginSession(identifier)).resolves.toBe(outcome);

    expect(getSessionSnapshot().user).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("waits for the password request to settle before restoring with a cookie", async () => {
    let finishLogin!: (response: Response) => void;
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockImplementationOnce(() => new Promise((resolve) => { finishLogin = resolve; }))
      .mockResolvedValueOnce(loginResponse());
    vi.stubGlobal("fetch", fetch);

    const attempt = login();
    const restore = restoreLoginSession(user.username.toUpperCase());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    finishLogin(brokenResponse());

    await expect(attempt).resolves.toMatchObject({ success: false });
    await expect(restore).resolves.toBe("restored");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([apiEndpoints.auth.login, apiEndpoints.auth.refresh]);
  });
});
