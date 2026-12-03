import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearSession,
  getSessionSnapshot,
  isLoggedIn,
  readStoredUser,
  storeSession,
} from "../auth/session";
import type { AuthUser } from "./types";
import { apiRequest, refreshSession } from "./client";
import { ApiError } from "./errors";

afterEach(() => {
  vi.unstubAllGlobals();
  clearSession();
  localStorage.clear();
});

const admin: AuthUser = {
  id: "00000000-0000-0000-0000-000000000001",
  username: "freedeeml",
  email: "freedeeml@local.invalid",
  role: "ADMIN",
  mustChangePassword: false,
};

describe("apiRequest", () => {
  it("cancels a stalled guest restore as soon as the user signs in", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      }))
      .mockResolvedValueOnce(Response.json({ token: "new-sign-in", user: admin }));
    vi.stubGlobal("fetch", fetch);

    const restore = refreshSession();
    const login = apiRequest("/api/auth/login", { method: "POST", skipAuth: true });

    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await expect(restore).resolves.toBe("unavailable");
    await expect(login).resolves.toMatchObject({ token: "new-sign-in" });
    expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/api/auth/refresh", "/api/auth/login"]);
  });

  it("waits for an aborted guest refresh body to settle and ignores its previous account", async () => {
    let finishBody!: (body: unknown) => void;
    const headersReceived = Response.json({});
    const readBody = vi.spyOn(headersReceived, "json").mockImplementation(() =>
      new Promise((resolve) => { finishBody = resolve; }),
    );
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(headersReceived)
      .mockResolvedValueOnce(Response.json({ token: "new-sign-in", user: admin }));
    vi.stubGlobal("fetch", fetch);

    const restore = refreshSession();
    await vi.waitFor(() => expect(readBody).toHaveBeenCalled());
    const login = apiRequest("/api/auth/login", { method: "POST", skipAuth: true });
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);

    finishBody({ token: "previous-account", user: admin });
    await expect(restore).resolves.toBe("unavailable");
    expect(getSessionSnapshot().user).toBeNull();
    await expect(login).resolves.toMatchObject({ token: "new-sign-in" });
  });

  it.each([
    { path: "/api/auth/login", signedIn: true },
    { path: "/api/auth/register", signedIn: false },
  ])("preserves refresh order for $path when signedIn=$signedIn", async ({ path, signedIn }) => {
    if (signedIn) storeSession(admin, "active-token");
    let finishRefresh!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finishRefresh = resolve; });
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(Response.json({ token: "new-sign-in", user: admin }));
    vi.stubGlobal("fetch", fetch);

    const restore = refreshSession();
    const mutation = apiRequest(path, { method: "POST", skipAuth: true });
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);

    finishRefresh(Response.json({ token: "refresh-token", user: admin }));
    await expect(restore).resolves.toBe("refreshed");
    await expect(mutation).resolves.toMatchObject({ token: "new-sign-in" });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/auth/refresh", path]);
  });

  it("aborts a stalled sign-in after 25 seconds and releases the next attempt", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn<typeof globalThis.fetch>()
        .mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        }))
        .mockResolvedValueOnce(Response.json({ token: "new-sign-in", user: admin }));
      vi.stubGlobal("fetch", fetch);
      const options = { method: "POST", skipAuth: true };
      const first = apiRequest("/api/auth/login", { ...options, signal: new AbortController().signal });
      const failure = expect(first).rejects.toMatchObject({ name: "AbortError" });
      const retry = apiRequest("/api/auth/login", options);

      await vi.advanceTimersByTimeAsync(24_999);
      expect(fetch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await failure;
      await expect(retry).resolves.toMatchObject({ token: "new-sign-in" });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([200, 401])("sends a sign-in with status %i once to the configured API origin", async (status) => {
    const apiOrigin = "https://configured.example.test:8443";
    const credentials = { login: "my-user", password: "test-password" };
    vi.stubEnv("VITE_API_BASE_URL", apiOrigin);
    vi.resetModules();
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ token: "configured-api-token", user: admin }, { status }));
    vi.stubGlobal("fetch", fetch);
    try {
      const { apiClient } = await import("./client");
      const { storeSession } = await import("../auth/session");
      storeSession(admin, "previous-token");
      const attempt = apiClient.post("/api/auth/login", credentials);

      if (status === 200) {
        await expect(attempt).resolves.toMatchObject({ token: "configured-api-token" });
      } else {
        await expect(attempt).rejects.toMatchObject({ status: 401 });
      }
      expect(fetch).toHaveBeenCalledExactlyOnceWith(`${apiOrigin}/api/auth/login`, expect.objectContaining({
        method: "POST",
        mode: "cors",
        credentials: "include",
        redirect: "error",
        body: JSON.stringify(credentials),
      }));
      expect(new Headers(fetch.mock.calls[0][1]?.headers).get("Authorization")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("uses the server JSON message and keeps the raw response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: "Target workout cell is not empty" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await expect(apiRequest("/api/workouts/grid")).rejects.toMatchObject({
      status: 409,
      message: "Target workout cell is not empty",
      body: '{"message":"Target workout cell is not empty"}',
    } satisfies Partial<ApiError>);
  });

  it("attaches the in-memory bearer token unless auth is skipped", async () => {
    storeSession(admin, "signed-token");
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await apiRequest("/api/auth/me");
    await apiRequest("/api/auth/login", { skipAuth: true });

    const firstHeaders = fetchMock.mock.calls[0][1].headers as Headers;
    const secondHeaders = fetchMock.mock.calls[1][1].headers as Headers;
    expect(firstHeaders.get("Authorization")).toBe("Bearer signed-token");
    expect(secondHeaders.get("Authorization")).toBeNull();
  });

  it("refreshes an expired access token and retries the original request", async () => {
    storeSession(admin, "expired-token");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === "/api/auth/refresh") {
        return new Response(JSON.stringify({ token: "fresh-token", user: admin }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const headers = init?.headers as Headers;
      if (headers.get("Authorization") === "Bearer expired-token") {
        return new Response(null, { status: 401 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest<{ ok: boolean }>("/api/admin/settings")).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/refresh");
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "POST", credentials: "include" });
    const retryHeaders = fetchMock.mock.calls[2][1]?.headers as Headers;
    expect(retryHeaders.get("Authorization")).toBe("Bearer fresh-token");
    expect(readStoredUser()).toEqual(admin);
    expect(getSessionSnapshot().token).toBe("fresh-token");
  });

  it("shares one refresh across concurrent expired requests", async () => {
    storeSession(admin, "expired-token");
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === "/api/auth/refresh") {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 0));
        return new Response(JSON.stringify({ token: "fresh-token", user: admin }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const headers = init?.headers as Headers;
      if (headers.get("Authorization") === "Bearer expired-token") {
        return new Response(null, { status: 401 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await Promise.all([
      apiRequest("/api/admin/settings"),
      apiRequest("/api/admin/agent-test-chats"),
    ]);

    expect(refreshCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("does not refresh twice when a late 401 used the previous token", async () => {
    storeSession(admin, "expired-token");
    let refreshCalls = 0;
    let oldTokenCalls = 0;
    let releaseLateResponse: (() => void) | undefined;
    const lateResponse = new Promise<void>((resolve) => {
      releaseLateResponse = resolve;
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === "/api/auth/refresh") {
        refreshCalls += 1;
        return new Response(JSON.stringify({ token: "fresh-token", user: admin }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const headers = init?.headers as Headers;
      if (headers.get("Authorization") === "Bearer expired-token") {
        oldTokenCalls += 1;
        if (oldTokenCalls === 2) {
          await lateResponse;
        }
        return new Response(null, { status: 401 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = apiRequest("/api/admin/settings");
    const late = apiRequest("/api/admin/agent-test-chats");
    await vi.waitFor(() => expect(getSessionSnapshot().token).toBe("fresh-token"));
    releaseLateResponse?.();
    await Promise.all([first, late]);

    expect(refreshCalls).toBe(1);
  });

  it("clears the stale local session when the refresh session has expired", async () => {
    storeSession(admin, "expired-token");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (input === "/api/auth/refresh") {
        return new Response(JSON.stringify({ message: "Session expired" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 401 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/api/admin/settings")).rejects.toMatchObject({ status: 401 });

    expect(isLoggedIn()).toBe(false);
    expect(readStoredUser()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the local session when refresh is temporarily unavailable", async () => {
    storeSession(admin, "expired-token");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (input === "/api/auth/refresh") {
        return new Response(JSON.stringify({ message: "Temporary outage" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 401 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/api/admin/settings")).rejects.toMatchObject({ status: 401 });

    expect(isLoggedIn()).toBe(true);
    expect(getSessionSnapshot().token).toBe("expired-token");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
