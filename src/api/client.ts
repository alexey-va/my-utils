import {
  clearSession,
  getSessionSnapshot,
  storeSession,
} from "../auth/session";
import { ApiError } from "./errors";
import { apiEndpoints } from "./endpoints";
import type { LoginResponse } from "./types";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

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
let cookieMutation: Promise<void> | null = null;

const cookieMutationPaths = new Set<string>([
  apiEndpoints.auth.login,
  apiEndpoints.auth.register,
  apiEndpoints.auth.logout,
  apiEndpoints.auth.credentials,
]);

async function withAuthTimeout<T>(send: (controller: AbortController) => Promise<T>, signal?: AbortSignal | null) {
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const timeout = window.setTimeout(() => controller.abort(), 10_000);
  try {
    return await send(controller);
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}

export function refreshSession(): Promise<RefreshResult> {
  return cookieMutation ? Promise.resolve("unavailable") : refreshAccessToken();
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

  if (path === apiEndpoints.auth.login && !options.signal?.aborted) guestRefresh?.abort();
  // Wait for earlier cookie writes, including a guest refresh whose headers already arrived.
  const mutation = Promise.all([cookieMutation, refreshPromise]).then(() =>
    withAuthTimeout(({ signal }) => request<T>(path, { ...options, signal }, true), options.signal),
  );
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
    const body = await response.text();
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

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return (await response.json()) as T;
  }

  return (await response.text()) as T;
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
