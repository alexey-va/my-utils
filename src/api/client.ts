import {
  clearSession,
  getSessionSnapshot,
  storeSession,
} from "../auth/session";
import { ApiError } from "./errors";
import { apiEndpoints } from "./endpoints";
import type { LoginResponse } from "./types";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
const AUTH_REQUEST_TIMEOUT = 10_000;
const LOGIN_REQUEST_TIMEOUT = 25_000;

export type ApiRequestOptions = RequestInit & {
  /** JSON body — sets Content-Type and stringifies. */
  json?: unknown;
  /** Skip Authorization header even when a token exists. */
  skipAuth?: boolean;
  /** Override decoding for a file or an empty successful response. */
  responseType?: "blob" | "void";
};

export function buildApiUrl(path: string): string {
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  let normalized = path.startsWith("/") ? path : `/${path}`;
  if (API_BASE_URL.endsWith("/api") && normalized.startsWith("/api/")) {
    normalized = normalized.slice(4);
  }
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

type RefreshResult = "refreshed" | "expired" | "unavailable";

let refreshPromise: Promise<RefreshResult> | null = null;
let guestRefresh: AbortController | null = null;
let guestRecoveryPaused = false;
let cookieMutation: Promise<void> | null = null;

const cookieMutationPaths = new Set<string>([
  apiEndpoints.auth.login,
  apiEndpoints.auth.register,
  apiEndpoints.auth.logout,
  apiEndpoints.auth.credentials,
]);

async function withAuthTimeout<T>(
  send: (controller: AbortController) => Promise<T>,
  signal?: AbortSignal | null,
  timeoutMs = AUTH_REQUEST_TIMEOUT,
) {
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    controller.signal.throwIfAborted();
    return await send(controller);
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}

export function refreshSession(): Promise<RefreshResult> {
  if (cookieMutation || (guestRecoveryPaused && !getSessionSnapshot().token)) {
    return Promise.resolve("unavailable");
  }
  return refreshAccessToken();
}

export function setGuestSessionRecoveryPaused(paused: boolean): void {
  guestRecoveryPaused = paused;
  if (paused) guestRefresh?.abort();
}

export function isLoginResponse(value: unknown): value is LoginResponse {
  if (!value || typeof value !== "object") return false;
  const { token, user } = value as Partial<LoginResponse>;
  return typeof token === "string" && token.trim().length > 0
    && !!user && typeof user === "object"
    && typeof user.id === "string" && user.id.length > 0
    && typeof user.username === "string" && user.username.length > 0
    && typeof user.email === "string"
    && (user.role === "USER" || user.role === "ADMIN")
    && typeof user.mustChangePassword === "boolean";
}

type RestoreLoginResult = "restored" | "expired" | "unavailable" | "different-account";

export function loginSessionRestoreUrl(): string | null {
  const url = buildApiUrl(apiEndpoints.auth.refresh);
  try {
    return new URL(url, document.baseURI).origin === window.location.origin ? url : null;
  } catch {
    return null;
  }
}

export async function restoreLoginSession(login: string): Promise<RestoreLoginResult> {
  const url = loginSessionRestoreUrl();
  const identifier = login.trim().toLowerCase();
  const session = getSessionSnapshot();
  if (!url || !identifier || session.token) return "unavailable";
  guestRefresh?.abort();

  return withCookieMutation(() => withAuthTimeout(async ({ signal }) => {
    if (getSessionSnapshot() !== session) return "unavailable";
    try {
      const response = await fetch(url, {
        method: "POST",
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        signal,
      });
      if (response.status === 401) return "expired";
      if (!response.ok) return "unavailable";

      const refreshed: unknown = await response.json();
      if (signal.aborted || getSessionSnapshot() !== session || !isLoginResponse(refreshed)) {
        return "unavailable";
      }
      const account = identifier.includes("@") ? refreshed.user.email : refreshed.user.username;
      if (account.toLowerCase() !== identifier) return "different-account";

      storeSession(refreshed.user, refreshed.token);
      return "restored";
    } catch {
      return "unavailable";
    }
  }));
}

function refreshAccessToken(): Promise<RefreshResult> {
  if (!refreshPromise) {
    const session = getSessionSnapshot();
    refreshPromise = withAuthTimeout<RefreshResult>(async (controller) => {
      const { signal } = controller;
      if (!session.token) guestRefresh = controller;
      try {
        const response = await fetch(buildApiUrl(apiEndpoints.auth.refresh), {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          signal,
        });
        const refreshed = response.ok ? (await response.json()) as LoginResponse : null;
        if (signal.aborted) return "unavailable";
        const currentSession = getSessionSnapshot();
        if (currentSession !== session) {
          return currentSession.token ? "refreshed" : "expired";
        }
        if (response.status === 401) {
          clearSession();
          return "expired";
        }
        if (!refreshed?.token || !refreshed.user) {
          return "unavailable";
        }
        storeSession(refreshed.user, refreshed.token);
        return "refreshed";
      } catch {
        return "unavailable";
      }
    }).finally(() => {
      guestRefresh = null;
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

type PerformedRequest = {
  response: Response;
  accessToken: string | null;
};

async function performRequest(
  path: string,
  options: ApiRequestOptions,
): Promise<PerformedRequest> {
  const { json, skipAuth, headers: initHeaders, body: initBody, ...init } = options;
  const headers = new Headers(initHeaders);

  if (json !== undefined) {
    headers.set("Content-Type", "application/json");
  }

  const accessToken = skipAuth ? null : getSessionSnapshot().token;
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  const response = await fetch(buildApiUrl(path), {
    ...init,
    credentials: init.credentials ?? "include",
    cache: accessToken || path.startsWith("/api/auth/") ? "no-store" : init.cache,
    headers,
    body: json !== undefined ? JSON.stringify(json) : initBody,
  });
  return { response, accessToken };
}

/**
 * Typed fetch wrapper for future backend calls.
 * Set `VITE_API_BASE_URL` in `.env` when the API is available.
 */
export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  if (options.method !== "POST" || !cookieMutationPaths.has(path)) {
    return request<T>(path, options);
  }

  const isLogin = path === apiEndpoints.auth.login;
  if (isLogin && !options.signal?.aborted) guestRefresh?.abort();
  return withCookieMutation(() => withAuthTimeout(
    ({ signal }) => request<T>(path, { ...options, signal }, true),
    options.signal,
    isLogin ? LOGIN_REQUEST_TIMEOUT : AUTH_REQUEST_TIMEOUT,
  ));
}

async function withCookieMutation<T>(write: () => Promise<T>): Promise<T> {
  // Wait for earlier cookie writes, including a guest refresh whose headers already arrived.
  const mutation = Promise.all([cookieMutation, refreshPromise]).then(write);
  const settled = mutation.then(() => undefined, () => undefined);
  cookieMutation = settled;
  try {
    return await mutation;
  } finally {
    if (cookieMutation === settled) {
      cookieMutation = null;
    }
  }
}

async function request<T>(
  path: string,
  options: ApiRequestOptions,
  changesCookie = false,
): Promise<T> {
  const { responseType, ...requestOptions } = options;
  const isLogin = path === apiEndpoints.auth.login && options.method === "POST";
  if (isLogin) {
    requestOptions.mode = "cors";
    requestOptions.redirect = "error";
    requestOptions.skipAuth = true;
  }

  const { response: initialResponse, accessToken } = await performRequest(path, requestOptions);
  let response = initialResponse;
  const currentToken = getSessionSnapshot().token;
  if (response.status === 401 && accessToken && currentToken) {
    const refreshResult = currentToken !== accessToken
      ? "refreshed"
      : await (changesCookie ? refreshAccessToken() : refreshSession());
    if (refreshResult === "refreshed") {
      ({ response } = await performRequest(path, requestOptions));
    }
  }

  if (!response.ok) {
    let body = "";
    try {
      body = await response.text();
    } catch (error) {
      if (!isLogin) throw error;
    }
    let message = body || response.statusText || `Request failed (${response.status})`;
    if (body && (response.headers.get("content-type") ?? "").includes("application/json")) {
      try {
        const parsed = JSON.parse(body) as { message?: unknown };
        if (typeof parsed.message === "string" && parsed.message.trim()) {
          message = parsed.message;
        }
      } catch {
        // Keep the raw response when a server labels malformed JSON as application/json.
      }
    }
    throw new ApiError(
      response.status,
      message,
      body,
    );
  }

  if (response.status === 204 || responseType === "void") {
    return undefined as T;
  }

  if (responseType === "blob") {
    return (await response.blob()) as T;
  }

  try {
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      return (await response.json()) as T;
    }
    return (await response.text()) as T;
  } catch (error) {
    if (isLogin) throw new ApiError(response.status, "Could not read the sign-in response.");
    throw error;
  }
}

export const apiClient = {
  get: <T>(path: string, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: "GET" }),
  post: <T>(path: string, json?: unknown, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: "POST", json }),
  put: <T>(path: string, json?: unknown, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: "PUT", json }),
  patch: <T>(path: string, json?: unknown, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: "PATCH", json }),
  delete: <T>(path: string, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: "DELETE" }),
};
