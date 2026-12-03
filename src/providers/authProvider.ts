import type { AuthProvider } from "@refinedev/core";
import { apiClient, ApiError } from "../api";
import { isLoginResponse, loginSessionRestoreUrl } from "../api/client";
import { apiEndpoints } from "../api/endpoints";
import { clearSessionAcrossTabs, isLoggedIn, readStoredUser, storeSession } from "../auth/session";
import { PATH_ACCOUNT, PATH_HOME } from "../config/paths";
import { unsubscribeBusinessPushOnLogout } from "../features/business/paymentPush";

export { restoreLoginSession, setGuestSessionRecoveryPaused } from "../api/client";

export const LOGIN_SESSION_RECOVERY_ERROR = "LoginSessionRecovery";

function unconfirmedLogin(message = "Could not confirm sign-in.") {
  return {
    success: false,
    error: { name: loginSessionRestoreUrl() ? LOGIN_SESSION_RECOVERY_ERROR : "Login failed", message },
  };
}

const cancelledLogin = {
  success: false,
  error: { name: "LoginCancelled", message: "Sign-in cancelled." },
};

export const authProvider: AuthProvider = {
  login: async ({ login, password, redirectTo, signal }) => {
    if (!login || !password) {
      return {
        success: false,
        error: { name: "Login failed", message: "Invalid credentials" },
      };
    }

    try {
      const res = await apiClient.post<unknown>(
        apiEndpoints.auth.login,
        { login, password },
        { skipAuth: true, signal },
      );
      if (signal?.aborted) return cancelledLogin;
      if (!isLoginResponse(res)) return unconfirmedLogin();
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
      if (signal?.aborted) return cancelledLogin;
      if (err instanceof ApiError) {
        if (err.status >= 200 && err.status < 300) return unconfirmedLogin();
        return {
          success: false,
          error: {
            name: "Login failed",
            message: err.status === 401 && !err.body ? "Invalid credentials" : err.message,
          },
        };
      }
      return unconfirmedLogin("Could not reach the server. Check your connection and try again.");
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
