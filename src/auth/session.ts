import type { AuthUser } from "../api/types";

let session: { user: AuthUser | null; token: string | null } = { user: null, token: null };
const sessionListeners = new Set<() => void>();
const signOutChannel = typeof window.BroadcastChannel === "function"
  ? new BroadcastChannel("my-utils-sign-out")
  : null;

signOutChannel?.addEventListener("message", () => clearSession());

export function getSessionSnapshot() {
  return session;
}

export function subscribeToSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

export function isLoggedIn(): boolean {
  return session.token !== null;
}

export function readStoredUser(): AuthUser | null {
  return session.user;
}

export function storeSession(user: AuthUser, token: string): void {
  session = { user, token };
  sessionListeners.forEach((listener) => listener());
}

export function clearSession(): void {
  session = { user: null, token: null };
  sessionListeners.forEach((listener) => listener());
}

export function clearSessionAcrossTabs(): void {
  clearSession();
  signOutChannel?.postMessage(null);
}

export function removeLegacySession(): void {
  try {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
  } catch {
    // Cookie-based recovery still works when script storage is unavailable.
  }
}
