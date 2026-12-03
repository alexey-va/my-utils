import type { AuthProvider } from "@refinedev/core";
import { apiClient, ApiError } from "../api";
import { apiEndpoints } from "../api/endpoints";
import type { LoginResponse } from "../api/types";
import { clearSessionAcrossTabs, isLoggedIn, readStoredUser, storeSession } from "../auth/session";
import { PATH_ACCOUNT, PATH_HOME } from "../config/paths";
import { unsubscribeBusinessPushOnLogout } from "../features/business/paymentPush";

export const authProvider: AuthProvider = {
  login: async ({ login, password, redirectTo }) => {
    if (!login || !password) {
      return {
        success: false,
        error: { name: "Login failed", message: "Invalid credentials" },
      };
    }

    try {
      const res = await apiClient.post<LoginResponse>(
        apiEndpoints.auth.login,
        { login, password },
        { skipAuth: true },
      );
      storeSession(res.user, res.token);
      return {
        success: true,
        redirectTo: res.user.mustChangePassword
          ? PATH_ACCOUNT
          : typeof redirectTo === "string"
            ? redirectTo
            : PATH_HOME,
      };
    } catch (err) {
      const message = err instanceof ApiError
        ? err.message
        : "Could not reach the server. Check your connection and try again.";
      return {
        success: false,
        error: { name: "Login failed", message },
      };
    }
  },
  logout: async () => {
    if (isLoggedIn()) {
      try {
        await apiClient.post(apiEndpoints.auth.logout, undefined, { responseType: "void" });
      } catch {
        if (isLoggedIn()) {
          return {
            success: false,
            error: { name: "Could not sign out", message: "Please try again." },
          };
        }
      }
    }
    await unsubscribeBusinessPushOnLogout();
    clearSessionAcrossTabs();
    return { success: true, redirectTo: PATH_HOME };
  },
  /** App shell is always reachable; use access control + RequireAuth for restricted routes. */
  check: async () => ({ authenticated: true }),
  getIdentity: async () => (isLoggedIn() ? readStoredUser() : null),
  getPermissions: async () => readStoredUser()?.role ?? null,
  onError: async (error) => ({ error }),
};
