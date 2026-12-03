import { afterEach, describe, expect, it } from "vitest";
import type { AuthUser } from "../api/types";
import {
  clearSession,
  getSessionSnapshot,
  isLoggedIn,
  readStoredUser,
  removeLegacySession,
  storeSession,
} from "./session";

const admin: AuthUser = {
  id: "00000000-0000-0000-0000-000000000001",
  username: "freedeeml",
  email: "freedeeml@local.invalid",
  role: "ADMIN",
  mustChangePassword: true,
};

afterEach(() => {
  clearSession();
  localStorage.clear();
});

describe("auth session", () => {
  it("keeps the access token and identity in memory only", () => {
    storeSession(admin, "signed-token");

    expect(isLoggedIn()).toBe(true);
    expect(getSessionSnapshot()).toEqual({ user: admin, token: "signed-token" });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("removes credentials saved by the old frontend without using them", () => {
    localStorage.setItem("token", "legacy-token");
    localStorage.setItem("user", JSON.stringify(admin));
    localStorage.setItem("theme", "graphite");

    removeLegacySession();

    expect(localStorage.getItem("token")).toBeNull();
    expect(localStorage.getItem("user")).toBeNull();
    expect(localStorage.getItem("theme")).toBe("graphite");
    expect(readStoredUser()).toBeNull();
  });

  it("clears both token and identity", () => {
    storeSession(admin, "signed-token");
    clearSession();

    expect(isLoggedIn()).toBe(false);
    expect(readStoredUser()).toBeNull();
  });
});
